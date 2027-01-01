import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { formatReport, type ProviderRun } from "./format.js";
import { CONTROL_TARGET, DEFAULT_HEALTH_CHECK } from "./health.js";
import { mergeNotTested, mergeRuns, mergeSettings } from "./merge.js";
import { shuffled, SiteGap, sleep, startPaced } from "./pacing.js";
import { own429IsPlanLimit, requestError } from "./providers/_shared.js";
import { makeExecutor, runWebAccessBenchmarkSuite } from "./runner.js";
import { WEB_ACCESS_BENCHMARK_CONFIG } from "./tests.const.js";
import type { Provider, RunSettings, Throttle, WebAccessBenchmarkConfig, WebAccessTestConfig } from "./types.js";
import { belowLimit, capacityTarget, checkCapacity, parseLimits } from "./volume.js";

test.before(() => mock.method(console, "log", () => {}));

const tests: WebAccessTestConfig[] = Array.from({ length: 100 }, (_, i) => ({ name: `t${i}`, url: `https://t${i}.test/`, containsText: "page" }));
const healthCheck = { ...DEFAULT_HEALTH_CHECK, retryDelaysMs: [1, 1] };
const base: WebAccessBenchmarkConfig = { attemptsPerTest: 5, timeoutMs: 1_000, concurrency: 25, providerConcurrency: 1, delayBetweenRequestsMs: 0, healthCheck };

/** Never fails a page, but answers 429 to a request sent while `planLimit` are already open. */
function limitedProvider(planLimit: number, latencyMs = 10) {
  const seen = { open: 0, most: 0, sent: 0 };
  const provider: Provider = {
    name: "fake",
    envKeys: [],
    fetch: async (url) => {
      seen.sent++;
      if (url !== CONTROL_TARGET.url && seen.open >= planLimit) {
        throw requestError("Fake", Object.assign(new Error("too many"), { status: 429 }), own429IsPlanLimit);
      }
      seen.most = Math.max(seen.most, ++seen.open);
      await sleep(latencyMs);
      seen.open--;
      return { body: url === CONTROL_TARGET.url ? "Example Domain" : "page", statusCode: 200 };
    }
  };
  return { provider, seen };
}

for (const planLimit of [5, 20]) {
  test(`25 sent at once on a plan that allows ${planLimit}: the pass is void, not scored`, async () => {
    const { provider, seen } = limitedProvider(planLimit);
    const result = await runWebAccessBenchmarkSuite(tests, makeExecutor(provider), { ...base, volume: true }, "fake");
    assert.match(result.stoppedReason ?? "", /^void: our requests went over our own plan's limit$/);
    assert.ok(seen.sent < 100, `stopped early, after ${seen.sent}`);
  });

  test(`the same run without the volume rules still scores the throttling (${planLimit})`, async () => {
    const result = await runWebAccessBenchmarkSuite(tests, makeExecutor(limitedProvider(planLimit).provider), base, "fake");
    assert.equal(result.stoppedReason, undefined);
    assert.equal(result.totalRequests, 500);
    assert.ok(result.overallSuccessRate < 1);
  });
}

test("25 sent at once on a plan that allows 25 is scored in full", async () => {
  const { provider, seen } = limitedProvider(25);
  const result = await runWebAccessBenchmarkSuite(tests, makeExecutor(provider), { ...base, volume: true }, "fake");
  assert.equal(result.stoppedReason, undefined);
  assert.deepEqual([result.successfulRequests, result.totalRequests, seen.most], [500, 500, 25]);
  assert.ok(result.averageInFlight! > 15 && result.averageInFlight! <= 25, String(result.averageInFlight));
  assert.ok(result.results.every((r) => r.attempts.every((a) => !Number.isNaN(Date.parse(a.startedAt ?? "")))));
});

/** Every attempt fails with this throttle; the control page is counted and works. */
async function allThrottled(throttle: Throttle, overrides: Partial<WebAccessBenchmarkConfig>) {
  let controls = 0;
  const result = await runWebAccessBenchmarkSuite(
    tests.slice(0, 20),
    async (target) => {
      if (target !== CONTROL_TARGET) return { success: false, latencyMs: 1, errorMessage: "Status 429", throttle };
      controls++;
      return { success: true, latencyMs: 1 };
    },
    { ...base, ...overrides },
    "fake"
  );
  return { controls, result };
}

test("a throttle within the plan and a target's 429 count as failures and never look like an outage", async () => {
  for (const throttle of ["provider", "target"] as const) {
    const { controls, result } = await allThrottled(throttle, { volume: true });
    assert.deepEqual([controls, result.stoppedReason, result.totalRequests, result.successfulRequests], [0, undefined, 100, 0]);
  }
});

test("a 429 nobody can explain leaves the pass void once it has finished", async () => {
  const { result } = await allThrottled("unclear", { volume: true });
  assert.equal(result.totalRequests, 100);
  assert.match(result.stoppedReason ?? "", /^void: 100 answers were 429 and do not say/);
});

test("the normal run is unchanged: same defaults, and every throttle is a failure that counts toward an outage", async () => {
  assert.deepEqual(WEB_ACCESS_BENCHMARK_CONFIG, { attemptsPerTest: 5, timeoutMs: 90_000, concurrency: 2, providerConcurrency: 15, delayBetweenRequestsMs: 500 });
  for (const throttle of ["account", "provider", "target", "unclear"] as const) {
    const { controls, result } = await allThrottled(throttle, { concurrency: 2 });
    assert.ok(controls >= 6, `${throttle}: ${controls} control pages`);
    assert.deepEqual([result.stoppedReason, result.totalRequests, result.successfulRequests], [undefined, 100, 0]);
  }
});

test("the outage streak is at least as long as the number of requests in flight", async () => {
  const run = async (concurrency: number): Promise<number> => {
    let sent = 0;
    let sentBeforeCheck = 0;
    await runWebAccessBenchmarkSuite(
      tests,
      async (target) => {
        if (target === CONTROL_TARGET) sentBeforeCheck ||= sent;
        else sent++;
        await sleep(1);
        return { success: target === CONTROL_TARGET, latencyMs: 1, errorMessage: "Status 403" };
      },
      { ...base, attemptsPerTest: 1, concurrency },
      "fake"
    );
    return sentBeforeCheck;
  };
  assert.ok((await run(2)) <= 17);
  assert.ok((await run(40)) >= 40);
});

test("requests open at the start rate instead of together", async () => {
  const starts: number[] = [];
  const from = Date.now();
  await startPaced(5, 50, async () => starts.push(Date.now() - from));
  starts.forEach((at, i) => assert.ok(at >= i * 20 - 2, `request ${i} at ${at}ms`));
});

test("one site's requests stay apart across providers and redone attempts", async () => {
  const siteGap = new SiteGap(30);
  const sent: number[] = [];
  let failures = 0;
  const one = [{ name: "a", url: "https://a.test/1" }, { name: "b", url: "https://a.test/2" }];
  const run = (outage: boolean) =>
    runWebAccessBenchmarkSuite(
      one,
      async (target) => {
        // Two failures, then a control page that fails twice: an outage, so both attempts are made again.
        if (target === CONTROL_TARGET) return { success: failures++ >= 2, latencyMs: 1, errorMessage: "down" };
        sent.push(Date.now());
        return { success: !outage || failures > 2, latencyMs: 1, errorMessage: "down" };
      },
      { ...base, attemptsPerTest: 2, concurrency: 2, siteGap, healthCheck: { ...healthCheck, trailing: 2 } },
      "fake"
    );
  const [redone] = await Promise.all([run(true), run(false)]);
  assert.equal(redone.discardedAttempts?.length, 4);
  assert.equal(sent.length, 12);
  // The gap runs from release to release; sending can follow a release by a millisecond or two.
  for (let i = 1; i < sent.length; i++) assert.ok(sent[i] - sent[i - 1] >= 27, `gap ${sent[i] - sent[i - 1]}ms`);
});

test("a seed always gives the same provider order", () => {
  const names = ["a", "b", "c", "d", "e", "f", "g", "h"];
  assert.deepEqual(shuffled(names, 7), shuffled(names, 7));
  assert.notDeepEqual(shuffled(names, 7), shuffled(names, 8));
  assert.deepEqual([...shuffled(names, 7)].sort(), names);
});

const entry = (provider: string, limit: number | "none") => ({ provider, limit, source: "pricing page", date: "2027-01-01" });

test("the limits file is checked, and a missing or low limit refuses the provider", () => {
  const limits = parseLimits(JSON.stringify([entry("a", 5), entry("b", 25), entry("c", "none")]));
  assert.deepEqual(belowLimit("a", limits, 25), { provider: "a", planLimit: 5, reason: "our plan allows 5 at once" });
  assert.equal(belowLimit("b", limits, 25), undefined);
  assert.equal(belowLimit("c", limits, 25), undefined);
  assert.match(belowLimit("d", limits, 25)!.reason, /not known/);
  for (const bad of [{ ...entry("a", 5), limit: "5" }, { ...entry("a", 5), limit: 0 }, { ...entry("a", 5), source: "" }, { ...entry("a", 5), date: "January" }]) {
    assert.throws(() => parseLimits(JSON.stringify([bad])), /Limits file/);
  }
  assert.throws(() => parseLimits(JSON.stringify([entry("a", 5), entry("a", 50)])), /twice/);
});

test("the capacity check needs every request open together and answered", async () => {
  const target = { name: "capacity", url: "https://slow.test/?wait=1", containsText: "page" };
  const check = (provider: Provider, rate = 1_000) => checkCapacity(makeExecutor(provider), target, 25, rate, 2_000);
  assert.equal(await check(limitedProvider(25, 200).provider), undefined);
  assert.match((await check(limitedProvider(20, 200).provider)) ?? "", /20 of 25 requests returned the page/);
  assert.match((await check(limitedProvider(25, 5).provider, 200)) ?? "", /before all 25 requests were open/);

  // Returns every page, but only works on five at a time.
  const urls = new Set<string>();
  let lane = 0;
  const lanes = Array.from({ length: 5 }, () => Promise.resolve());
  const queueing: Provider = {
    name: "queue",
    envKeys: [],
    fetch: async (url) => {
      urls.add(url);
      const i = lane++ % 5;
      await (lanes[i] = lanes[i].then(() => sleep(100)));
      return { body: "page", statusCode: 200 };
    }
  };
  assert.match((await check(queueing)) ?? "", /as if queued/);
  assert.equal(urls.size, 25);
});

test("a few slow requests only warn", async () => {
  let n = 0;
  const retrying: Provider = {
    name: "retry",
    envKeys: [],
    fetch: async () => {
      await sleep(++n % 5 === 0 ? 500 : 200);
      return { body: "page", statusCode: 200 };
    }
  };
  const warnings: string[] = [];
  const target = { name: "capacity", url: "https://slow.test/", containsText: "page" };
  assert.equal(await checkCapacity(makeExecutor(retrying), target, 25, undefined, 5_000, (m) => warnings.push(m)), undefined);
  assert.equal(warnings.length, 1);
});

test("the capacity page must be given and must not be example.com", () => {
  assert.throws(() => capacityTarget(undefined, "x"), /--capacity-url/);
  assert.throws(() => capacityTarget("https://slow.test/", undefined), /--capacity-text/);
  assert.throws(() => capacityTarget("https://www.example.com/", "x"), /not example\.com/);
  assert.equal(capacityTarget("https://slow.test/", "x").url, "https://slow.test/");
});

const settings: RunSettings = { volume: true, timeoutMs: 90_000, concurrency: 25, providerConcurrency: 1, delayBetweenRequestsMs: 0, startRate: 5, siteGapMs: 1_000, order: "random", seed: 1, providerOrder: ["b", "a"] };

test("merge refuses files with different settings and still takes old files", () => {
  const merged = mergeSettings([{ path: "1", settings }, { path: "2", settings: { ...settings, seed: 2, providerOrder: ["c"] } }]);
  assert.equal(merged?.concurrency, 25);
  assert.equal(merged?.seed, undefined);
  assert.throws(() => mergeSettings([{ path: "1", settings }, { path: "2", settings: { ...settings, volume: false, concurrency: 2 } }]), /different settings than 1: volume, concurrency/);
  assert.throws(() => mergeSettings([{ path: "1", settings }, { path: "old" }]), /only one of them records/);
  assert.equal(mergeSettings([{ path: "old1" }, { path: "old2" }]), undefined);
});

async function scored(provider: string): Promise<ProviderRun> {
  const result = await runWebAccessBenchmarkSuite(tests.slice(0, 3), async () => ({ success: true, latencyMs: 10 }), { ...base, volume: true }, provider);
  return { provider, result: { ...result, planLimit: 50 } };
}

test("a provider scored in a later file leaves the not-tested list", async () => {
  const [a, c] = [await scored("a"), await scored("c")];
  const files = [
    { path: "1", providers: [{ provider: "a", ...a.result }], notTested: [{ provider: "b", reason: "low" }, { provider: "c", reason: "void" }] },
    { path: "2", providers: [{ provider: "c", ...c.result }], notTested: [] }
  ];
  const runs = mergeRuns(files);
  assert.deepEqual(runs.map((r) => r.provider), ["a", "c"]);
  assert.deepEqual(mergeNotTested(files, runs), [{ provider: "b", reason: "low" }]);
});

test("a volume pass gets its own table, and a normal or old file keeps the main one", async () => {
  const run = await scored("a");
  const report = formatReport([run], { settings, notTested: [{ provider: "b", planLimit: 5, reason: "our plan allows 5 at once" }] });
  assert.match(report, /^Volume pass: 25 requests at once\. Separate from the main score\./);
  assert.match(report, /Plan Limit/);
  assert.match(report, /^a +\| 100\.0% +\|.*\| 50 +\|/m);
  assert.match(report, /^b +\| Not tested +\| - +\| - +\| 5 +\| -/m);
  assert.match(report, /^b: not tested, our plan allows 5 at once$/m);
  const main = formatReport([run], {});
  assert.doesNotMatch(main, /Volume|Plan Limit|Not tested/);
  assert.equal(formatReport([run], { settings: { ...settings, volume: false } }), main);
});

test("a volume pass lists routers apart and keeps them out of other providers' latency", async () => {
  const direct = await scored("a");
  const router = { ...(await scored("a")), provider: "scrapeops" };
  const failed: ProviderRun = {
    provider: "b",
    result: { ...direct.result, results: direct.result.results.map((r) => ({ ...r, attempts: r.attempts.map((a) => ({ ...a, success: false })) })) }
  };
  const slow: ProviderRun = {
    ...router,
    result: { ...router.result, results: router.result.results.map((r) => ({ ...r, attempts: r.attempts.map((a) => ({ ...a, latencyMs: 9_000 })) })) }
  };
  const without = formatReport([direct, failed], { settings });
  const report = formatReport([slow, direct, failed], { settings });
  const [, ranked, routers] = report.split("\n\n");
  assert.equal(ranked, without.split("\n\n")[1].split("\n\n")[0]);
  assert.match(routers, /^Routers \(listed separately, not ranked\)\nProvider/);
  assert.match(routers, /^scrapeops +\| 100\.0% +\| 9\.00s/m);
  const notTested = [{ provider: "scrapeops", planLimit: 5, reason: "our plan allows 5 at once" }];
  const untested = formatReport([direct], { settings, notTested });
  assert.ok(untested.indexOf("Routers (") < untested.indexOf("Not tested") && untested.includes("Routers ("));
});
