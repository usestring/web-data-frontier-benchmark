import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { CONTROL_TARGET, DEFAULT_HEALTH_CHECK, type HealthCheckConfig } from "./health.js";
import { mergeRuns } from "./merge.js";
import { runWebAccessBenchmarkSuite } from "./runner.js";
import type { WebAccessBenchmarkConfig, WebAccessTestConfig } from "./types.js";

// The runner logs every attempt; the test runner can misread that much output from a child process.
test.before(() => mock.method(console, "log", () => {}));

const tests: WebAccessTestConfig[] = Array.from({ length: 10 }, (_, i) => ({ name: `t${i}`, url: `https://t${i}.test/` }));
const healthCheck: HealthCheckConfig = { ...DEFAULT_HEALTH_CHECK, retryDelaysMs: [1, 1] };

/**
 * Runs 50 attempts. `passes` decides each target attempt from the number sent so far; `controlPasses`
 * decides each control fetch from the number of control fetches so far.
 */
async function run(
  passes: (sent: number, name: string) => boolean,
  controlPasses: (n: number) => boolean,
  overrides: Partial<WebAccessBenchmarkConfig> = {}
) {
  let sent = 0;
  let controls = 0;
  const result = await runWebAccessBenchmarkSuite(
    tests,
    async (target) => {
      const ok = target === CONTROL_TARGET ? controlPasses(controls++) : passes(sent++, target.name);
      return ok ? { success: true, latencyMs: 1 } : { success: false, latencyMs: 1, errorMessage: "Status 403" };
    },
    { attemptsPerTest: 5, timeoutMs: 1_000, concurrency: 1, providerConcurrency: 1, delayBetweenRequestsMs: 0, healthCheck, ...overrides },
    "fake"
  );
  return { sent, controls, result };
}

test("blocked targets are scored as failures when the control page works", async () => {
  const { sent, controls, result } = await run(() => false, () => true);
  assert.equal(sent, 50);
  assert.equal(controls, 4); // three streaks of 15, then the trailing 5
  assert.equal(result.totalRequests, 50);
  assert.equal(result.successfulRequests, 0);
  assert.equal(result.stoppedReason, undefined);
  assert.equal(result.discardedAttempts, undefined);
});

test("a provider that stays down is stopped", async () => {
  const { sent, result } = await run((n) => n < 10, () => false);
  assert.equal(sent, 25);
  assert.equal(result.totalRequests, 25);
  assert.match(result.stoppedReason ?? "", /control page \(Status 403\)/);
});

for (const concurrency of [1, 2, 7]) {
  test(`a temporary outage is waited out and its attempts redone (concurrency ${concurrency})`, async () => {
    let down = false;
    const { result } = await run(
      (n) => {
        if (n === 10) down = true;
        return !down;
      },
      (n) => {
        if (n === 2) down = false;
        return !down;
      },
      { concurrency }
    );
    assert.equal(result.stoppedReason, undefined);
    assert.equal(result.totalRequests, 50);
    assert.equal(result.successfulRequests, 50);
    assert.ok(result.results.every((r) => r.totalAttempts === 5));
    assert.ok((result.discardedAttempts?.length ?? 0) >= 15);
  });
}

test("a request sent before an outage that passes during it does not hide the outage", async () => {
  // Everything after the slow first request fails until the control page has failed twice.
  let sent = 0;
  let controls = 0;
  const result = await runWebAccessBenchmarkSuite(
    tests,
    async (target) => {
      const fail = { success: false, latencyMs: 1, errorMessage: "connection closed" };
      const pass = { success: true, latencyMs: 1 };
      if (target === CONTROL_TARGET) return controls++ < 2 ? fail : pass;
      if (sent++ === 0) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return pass;
      }
      return controls < 3 ? fail : pass;
    },
    { attemptsPerTest: 5, timeoutMs: 1_000, concurrency: 2, providerConcurrency: 1, delayBetweenRequestsMs: 0, healthCheck },
    "fake"
  );
  assert.equal(result.discardedAttempts?.length, 15);
  assert.equal(result.successfulRequests, 50);
});

test("attempts run in rounds over all targets", async () => {
  const order: string[] = [];
  await run((_, name) => order.push(name) > 0, () => true);
  assert.deepEqual(order.slice(0, 11), ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t0"]);
});

test("an outage in the last few attempts is caught", async () => {
  const { result } = await run((n) => n < 44, () => false);
  assert.match(result.stoppedReason ?? "", /control page/);
});

test("one failed control request is not an outage", async () => {
  const { result } = await run(() => false, (n) => n % 2 === 1);
  assert.equal(result.totalRequests, 50);
  assert.equal(result.stoppedReason, undefined);
});

test("a provider that keeps going down is stopped instead of retried forever", async () => {
  const { result } = await run(() => false, (n) => n % 3 === 2);
  assert.match(result.stoppedReason ?? "", /stopped answering 6 times/);
});

test("without a health check nothing is fetched beyond the targets", async () => {
  const { sent, controls } = await run(() => false, () => false, { healthCheck: undefined });
  assert.deepEqual([sent, controls], [50, 0]);
});

test("merge accepts matching runs and refuses anything not comparable", async () => {
  const { result } = await run(() => true, () => true);
  const a = { provider: "a", ...result };
  const b = { provider: "b", ...result };
  assert.deepEqual(mergeRuns([{ path: "1", providers: [a] }, { path: "2", providers: [b] }]).map((r) => r.provider), ["a", "b"]);
  assert.throws(() => mergeRuns([{ path: "1", providers: [a] }, { path: "2", providers: [a] }]), /already/);
  assert.throws(() => mergeRuns([{ path: "1", providers: [a, { ...b, stoppedReason: "down" }] }]), /stopped early/);
  assert.throws(() => mergeRuns([{ path: "1", providers: [a, { ...b, results: b.results.slice(1) }] }]), /different targets/);
});
