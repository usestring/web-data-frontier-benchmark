import { normalizeBody, validateResponse } from "./check.js";
import { checkProvider } from "./health.js";
import type {
  AttemptResult,
  Provider,
  RequestExecutorFn,
  WebAccessAggregatedResult,
  WebAccessBenchmarkConfig,
  WebAccessBenchmarkResult,
  WebAccessTestConfig
} from "./types.js";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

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
      const { body, statusCode } = await Promise.race([
        provider.fetch(test.url, { timeoutMs, signal: controller.signal }),
        deadline
      ]);
      // Normalize here so every adapter is scored on a string, whatever body type it hands back.
      return validateResponse(normalizeBody(body), statusCode, Date.now() - startTime, test.containsText);
    } catch (error) {
      return {
        success: false,
        latencyMs: Date.now() - startTime,
        errorMessage: error instanceof Error ? error.message : String(error)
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
  const { attemptsPerTest, timeoutMs, concurrency, delayBetweenRequestsMs } = config;
  const testArray = Array.isArray(tests) ? tests : [];

  console.log(
    `Starting ${label} benchmark — ${testArray.length} tests × ${attemptsPerTest} attempts (concurrency ${concurrency}, timeout ${timeoutMs}ms)`
  );

  const tasks: TestAttemptTask[] = testArray.flatMap((test) =>
    Array.from({ length: attemptsPerTest }, (_, i) => ({ test, attemptIndex: i }))
  );

  const resultsByTest = new Map<string, AttemptResult[]>();
  for (const test of testArray) {
    resultsByTest.set(test.name, []);
  }

  const health = config.healthCheck;
  /** Failures since the last pass or healthy control page, in completion order. */
  let streak: { task: TestAttemptTask; result: AttemptResult }[] = [];
  let checking: Promise<void> | undefined;
  let stoppedReason: string | undefined;
  let redoneAttempts = 0;
  let recoveries = 0;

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
      console.log(`  - ${label}: answering again; redoing ${streak.length} attempts`);
      for (const { task, result } of streak) {
        const attempts = resultsByTest.get(task.test.name)!;
        attempts.splice(attempts.indexOf(result), 1);
        tasks.push(task);
      }
      redoneAttempts += streak.length;
    }
    streak = [];
  };
  /** One check at a time; every worker waits for it before taking more work. */
  const startCheck = (): Promise<void> =>
    (checking ??= check().finally(() => {
      checking = undefined;
    }));

  let nextTask = 0;
  const worker = async (): Promise<void> => {
    while (!stoppedReason) {
      if (checking) await checking;
      if (stoppedReason || nextTask >= tasks.length) return;
      const task = tasks[nextTask++];
      if (delayBetweenRequestsMs > 0) await sleep(delayBetweenRequestsMs);
      const result = await executeRequest(task.test, timeoutMs, task.attemptIndex);
      resultsByTest.get(task.test.name)!.push(result);
      const status = result.success ? "✓" : "✗";
      const detail = result.errorMessage ? ` (${result.errorMessage})` : "";
      console.log(`  ${status} ${label}/${task.test.name} #${task.attemptIndex + 1} ${result.latencyMs}ms${detail}`);

      if (result.success) streak = [];
      else streak.push({ task, result });
      if (health && streak.length >= health.streak && new Set(streak.map((f) => f.task.test.name)).size >= health.targets) {
        await startCheck();
      }
    }
  };
  const runWorkers = () => Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()));

  await runWorkers();
  // An account can also fail in the last few attempts, which are too few to trigger the check above.
  while (health && !stoppedReason && streak.length >= health.trailing) {
    await startCheck();
    await runWorkers();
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
    ...(redoneAttempts > 0 ? { redoneAttempts } : {}),
    ...(stoppedReason ? { stoppedReason } : {})
  };
}
