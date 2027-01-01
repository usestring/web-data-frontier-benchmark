import { normalizeBody, validateResponse } from "./check.js";
import { checkProvider } from "./health.js";
import { sleep, startPaced } from "./pacing.js";
import type {
  AttemptResult,
  DiscardedAttempt,
  Provider,
  RequestExecutorFn,
  Throttle,
  WebAccessAggregatedResult,
  WebAccessBenchmarkConfig,
  WebAccessBenchmarkResult,
  WebAccessTestConfig
} from "./types.js";

interface TestAttemptTask {
  test: WebAccessTestConfig;
  attemptIndex: number;
}

/** Wraps a provider's fetch in the shared timeout / latency / validation harness. */
export function makeExecutor(provider: Provider): RequestExecutorFn {
  return async (test, timeoutMs) => {
    const startTime = Date.now();
    const controller = new AbortController();
    // The deadline settles the attempt even when an adapter ignores the abort signal; otherwise a
    // request that never returns leaves its promise pending and the run can never finish.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`Timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });

    try {
      const { body, statusCode, throttle = statusCode === 429 ? "target" : undefined } = await Promise.race([
        provider.fetch(test.url, { timeoutMs, signal: controller.signal }),
        deadline
      ]);
      // Normalize here so every adapter is scored on a string, whatever body type it hands back.
      const result = validateResponse(normalizeBody(body), statusCode, Date.now() - startTime, test.containsText);
      return throttle ? { ...result, throttle } : result;
    } catch (error) {
      const throttle = error instanceof Error && "throttle" in error ? (error.throttle as Throttle) : undefined;
      return {
        success: false,
        latencyMs: Date.now() - startTime,
        errorMessage: error instanceof Error ? error.message : String(error),
        ...(throttle ? { throttle } : {})
      };
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Consolidates per-attempt data into a single result per test for easier comparison */
function aggregateTestResults(test: WebAccessTestConfig, attempts: AttemptResult[]): WebAccessAggregatedResult {
  const successCount = attempts.filter((a) => a.success).length;
  const latencies = attempts.map((a) => a.latencyMs);
  const errors = [...new Set(attempts.filter((a) => a.errorMessage).map((a) => a.errorMessage!))];

  return {
    testName: test.name,
    url: test.url,
    totalAttempts: attempts.length,
    successCount,
    successRate: successCount / attempts.length,
    avgLatencyMs: latencies.reduce((a, b) => a + b, 0) / latencies.length,
    minLatencyMs: Math.min(...latencies),
    maxLatencyMs: Math.max(...latencies),
    errors,
    attempts
  };
}

/** Generic entry point for benchmarking web access APIs across test URLs */
export async function runWebAccessBenchmarkSuite(
  tests: WebAccessTestConfig[],
  executeRequest: RequestExecutorFn,
  config: WebAccessBenchmarkConfig,
  label: string
): Promise<WebAccessBenchmarkResult> {
  const startTime = Date.now();
  const { attemptsPerTest, timeoutMs, concurrency, delayBetweenRequestsMs, startRate, siteGap, volume } = config;
  const testArray = Array.isArray(tests) ? tests : [];

  console.log(
    `Starting ${label} benchmark — ${testArray.length} tests × ${attemptsPerTest} attempts (concurrency ${concurrency}, timeout ${timeoutMs}ms)`
  );

  // One attempt at every target, then the next round, so repeated attempts at one target are spread over
  // the run instead of arriving as a burst.
  const tasks: TestAttemptTask[] = Array.from({ length: attemptsPerTest }, (_, attemptIndex) =>
    testArray.map((test) => ({ test, attemptIndex }))
  ).flat();

  const resultsByTest = new Map<string, AttemptResult[]>();
  for (const test of testArray) {
    resultsByTest.set(test.name, []);
  }

  const health = config.healthCheck;
  type Completed = { task: TestAttemptTask; result: AttemptResult };
  /** Attempts in completion order since the last pass or healthy control page; the first is always a failure. */
  let recent: Completed[] = [];
  /** Set when a streak looks like an outage. Workers then finish what they are running and take nothing new. */
  let suspected = false;
  let stoppedReason: string | undefined;
  const discardedAttempts: DiscardedAttempt[] = [];
  let recoveries = 0;
  let busyMs = 0;
  let firstSent = Infinity;
  let lastDone = 0;

  // Requests in flight together can all fail from one event, so the streak must be at least that long.
  const looksLikeOutage = (): boolean =>
    recent.length >= Math.max(health!.streak, concurrency) && new Set(recent.map((c) => c.task.test.name)).size >= health!.targets;

  /** Runs only while no attempt is in flight, so `recent` holds everything the outage could have touched. */
  const check = async (): Promise<void> => {
    const { outcome, lastError } = await checkProvider(
      executeRequest,
      timeoutMs,
      health!,
      (message) => console.log(`  - ${label}: ${message}`),
      sleep
    );
    if (outcome === "down") {
      stoppedReason = `it could not fetch the control page (${lastError})`;
    } else if (outcome === "recovered") {
      if (++recoveries > health!.maxRecoveries) {
        stoppedReason = `it stopped answering ${recoveries} times`;
        return;
      }
      const failed = recent.filter(({ result }) => !result.success);
      console.log(`  - ${label}: answering again; redoing ${failed.length} attempts`);
      for (const { task, result } of failed) {
        const attempts = resultsByTest.get(task.test.name)!;
        attempts.splice(attempts.indexOf(result), 1);
        discardedAttempts.push({ testName: task.test.name, ...result });
        tasks.push(task);
      }
    }
    recent = [];
    suspected = false;
  };

  let nextTask = 0;
  const worker = async (): Promise<void> => {
    while (!suspected && !stoppedReason && nextTask < tasks.length) {
      const task = tasks[nextTask++];
      if (delayBetweenRequestsMs > 0) await sleep(delayBetweenRequestsMs);
      if (siteGap) await siteGap.wait(task.test.url);
      const sentAt = Date.now();
      const result = { ...(await executeRequest(task.test, timeoutMs, task.attemptIndex)), startedAt: new Date(sentAt).toISOString() };
      firstSent = Math.min(firstSent, sentAt);
      lastDone = Date.now();
      busyMs += lastDone - sentAt;
      resultsByTest.get(task.test.name)!.push(result);
      const status = result.success ? "✓" : "✗";
      const detail = result.errorMessage ? ` (${result.errorMessage})` : "";
      console.log(`  ${status} ${label}/${task.test.name} #${task.attemptIndex + 1} ${result.latencyMs}ms${detail}`);

      // Once an outage is suspected, a late pass was probably sent before it began and must not hide it.
      if (result.success && !suspected) recent = [];
      // At volume a throttled request says nothing about an outage. The normal run keeps counting it, because an
      // account that is out of quota also answers 429 to everything.
      else if (!(volume && result.throttle)) recent.push({ task, result });
      if (volume && result.throttle === "account") stoppedReason = "void: our requests went over our own plan's limit";
      if (health && looksLikeOutage()) suspected = true;
    }
  };

  do {
    await startPaced(Math.min(concurrency, tasks.length), startRate, worker);
    if (stoppedReason) break;
    // An account can also fail in the last few attempts, which are too few to look like an outage above.
    if (suspected || (health && recent.length >= health.trailing)) await check();
  } while (!stoppedReason && nextTask < tasks.length);

  if (volume && !stoppedReason) {
    const unclear = [...resultsByTest.values()].flat().filter((a) => a.throttle === "unclear").length;
    if (unclear > 0) stoppedReason = `void: ${unclear} answers were 429 and do not say whether our own plan's limit was the cause`;
  }

  const aggregatedResults: WebAccessAggregatedResult[] = [];
  let totalSuccesses = 0;
  let totalRequests = 0;

  for (const test of testArray) {
    const attempts = resultsByTest.get(test.name)!;
    // Only a stopped run leaves targets without attempts.
    if (attempts.length === 0) continue;
    const aggregated = aggregateTestResults(test, attempts);
    aggregatedResults.push(aggregated);
    totalSuccesses += aggregated.successCount;
    totalRequests += aggregated.totalAttempts;
  }

  return {
    durationMs: Date.now() - startTime,
    totalRequests,
    successfulRequests: totalSuccesses,
    overallSuccessRate: totalRequests > 0 ? totalSuccesses / totalRequests : 0,
    results: aggregatedResults,
    ...(lastDone > firstSent ? { averageInFlight: busyMs / (lastDone - firstSent) } : {}),
    ...(discardedAttempts.length > 0 ? { discardedAttempts } : {}),
    ...(stoppedReason ? { stoppedReason } : {})
  };
}
