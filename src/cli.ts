import "dotenv/config";
import { extname, join } from "node:path";
import { rmSync } from "node:fs";
import { formatReport, saveComparisonReport, saveResultsJSON, type ProviderRun, type RunContext } from "./format.js";
import { PROVIDERS } from "./providers/index.js";
import { makeRecordingExecutor } from "./failures.js";
import { CONTROL_TARGET, DEFAULT_HEALTH_CHECK } from "./health.js";
import { shuffled, SiteGap } from "./pacing.js";
import { makeExecutor, runWebAccessBenchmarkSuite } from "./runner.js";
import { WEB_ACCESS_ALL_TESTS, WEB_ACCESS_BENCHMARK_CONFIG } from "./tests.const.js";
import type { NotTested, Provider, RunSettings, WebAccessBenchmarkConfig, WebAccessTestConfig } from "./types.js";
import { belowLimit, capacityTarget, checkCapacity, readLimits, VOLUME_DEFAULTS } from "./volume.js";

interface CliOptions {
  providers?: string[];
  tests?: string[];
  attempts?: number;
  concurrency?: number;
  providerConcurrency?: number;
  out?: string;
  reportOut?: string;
  failuresDir?: string;
  noHealthCheck?: boolean;
  volumeLimits?: string;
  capacityUrl?: string;
  capacityText?: string;
  startRate?: number;
  siteGapMs?: number;
  delayMs?: number;
  seed?: number;
  help: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = (): string => argv[++i];
    const nextNumber = (): number => {
      const value = Number(next());
      if (!(value >= 0)) throw new Error(`${arg} needs a number`);
      return value;
    };
    switch (arg) {
      case "--providers":
        opts.providers = next().split(",").map((s) => s.trim()).filter(Boolean);
        break;
      case "--tests":
        opts.tests = next().split(",").map((s) => s.trim()).filter(Boolean);
        break;
      case "--attempts":
        opts.attempts = Number.parseInt(next(), 10);
        break;
      case "--concurrency":
        opts.concurrency = Number.parseInt(next(), 10);
        break;
      case "--provider-concurrency":
        opts.providerConcurrency = Number.parseInt(next(), 10);
        break;
      case "--out":
        opts.out = next();
        break;
      case "--report-out":
        opts.reportOut = next();
        break;
      case "--failures-dir":
        opts.failuresDir = next();
        break;
      case "--no-health-check":
        opts.noHealthCheck = true;
        break;
      case "--volume-limits":
        opts.volumeLimits = next();
        if (!opts.volumeLimits) throw new Error("--volume-limits needs a file");
        break;
      case "--capacity-url":
        opts.capacityUrl = next();
        break;
      case "--capacity-text":
        opts.capacityText = next();
        break;
      case "--start-rate":
        opts.startRate = nextNumber();
        break;
      case "--site-gap-ms":
        opts.siteGapMs = nextNumber();
        break;
      case "--delay-ms":
        opts.delayMs = nextNumber();
        break;
      case "--seed":
        opts.seed = nextNumber();
        break;
      case "-h":
      case "--help":
        opts.help = true;
        break;
      default:
        console.warn(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

const HELP = `
Web Data Frontier Benchmark — compare web access / scrape APIs against a fixed test suite.

Usage:
  npm run benchmark -- [options]      (Node)
  bun run src/cli.ts [options]        (Bun)

Options:
  --providers <a,b>    Only run these providers (default: all with keys set)
  --tests <a,b>        Only run these test fixtures by name (default: all)
  --attempts <n>       Attempts per test (default: ${WEB_ACCESS_BENCHMARK_CONFIG.attemptsPerTest})
  --concurrency <n>    Parallel requests per provider (default: ${WEB_ACCESS_BENCHMARK_CONFIG.concurrency})
  --provider-concurrency <n>  Providers to benchmark at once (default: ${WEB_ACCESS_BENCHMARK_CONFIG.providerConcurrency})
  --out <file>         Results JSON path (default: results/benchmark-<timestamp>.json)
  --report-out <file>  Rendered report path (default: the results path with a .txt extension)
  --failures-dir <dir> Keep evidence for every failed attempt: <dir>/<provider>/<test>-<attempt>.{html,txt}
                       (body as scored, capped at 2 MB) plus a .json sidecar (status, latency, error, trace id)
  --no-health-check    Never check whether a failing provider is down (default: check, wait and redo; if it
                       stays down, stop it, leave it out of the results and exit 1)
  --delay-ms <n>       Wait before each request on each parallel slot (default: ${WEB_ACCESS_BENCHMARK_CONFIG.delayBetweenRequestsMs})
  --start-rate <n>     Open this many requests a second until all parallel slots are in use (default: all at once)
  --site-gap-ms <n>    Minimum time between requests to one site, shared by all providers (default: none)
  --seed <n>           Run the providers in the random order this number gives (default: listed order)
  -h, --help           Show this help

Volume pass (a separate table; see the README):
  --volume-limits <file>  Run a volume pass, with each provider's plan limit read from this JSON file. Changes the
                       defaults to --concurrency ${VOLUME_DEFAULTS.concurrency} --provider-concurrency ${VOLUME_DEFAULTS.providerConcurrency} --start-rate ${VOLUME_DEFAULTS.startRate} --site-gap-ms ${VOLUME_DEFAULTS.siteGapMs}
                       --delay-ms ${VOLUME_DEFAULTS.delayBetweenRequestsMs} and a random provider order
  --capacity-url <url> Slow page you host, for the capacity check (required for a volume pass)
  --capacity-text <s>  Text that page contains (required for a volume pass)

Set provider API keys in a .env file (see .env.example). A provider runs only when all of
its required keys are present.
`;

function selectProviders(opts: CliOptions): { active: Provider[]; skipped: string[] } {
  const requested = opts.providers
    ? PROVIDERS.filter((p) => opts.providers!.some((name) => name.toLowerCase() === p.name.toLowerCase()))
    : PROVIDERS;

  const active: Provider[] = [];
  const skipped: string[] = [];
  for (const provider of requested) {
    const missing = provider.envKeys.filter((k) => !process.env[k]);
    if (missing.length === 0) active.push(provider);
    else skipped.push(`${provider.name} (missing ${missing.join(", ")})`);
  }
  return { active, skipped };
}

function selectTests(opts: CliOptions): WebAccessTestConfig[] {
  if (!opts.tests) return WEB_ACCESS_ALL_TESTS;
  const wanted = new Set(opts.tests.map((t) => t.toLowerCase()));
  return WEB_ACCESS_ALL_TESTS.filter((t) => wanted.has(t.name.toLowerCase()));
}

function defaultReportPath(resultsPath: string): string {
  const extension = extname(resultsPath);
  return extension ? `${resultsPath.slice(0, -extension.length)}.txt` : `${resultsPath}.txt`;
}

/** 429 answers from one provider that are worth a look before its score is published. */
const THROTTLE_WARNING = 15;

/** Fetches the control page through every provider, four at a time, trying each twice. */
async function failingControlPage(providers: Provider[], timeoutMs: number): Promise<string[]> {
  const failed: string[] = [];
  const queue = [...providers];
  const worker = async (): Promise<void> => {
    for (let provider = queue.shift(); provider; provider = queue.shift()) {
      const execute = makeExecutor(provider);
      let result = await execute(CONTROL_TARGET, timeoutMs);
      if (!result.success) result = await execute(CONTROL_TARGET, timeoutMs);
      if (!result.success) failed.push(`${provider.name}: ${result.errorMessage}`);
    }
  };
  await Promise.all(Array.from({ length: 4 }, () => worker()));
  return failed;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(HELP);
    return;
  }

  const selected = selectProviders(opts);
  const { skipped } = selected;
  let { active } = selected;
  const tests = selectTests(opts);
  const limits = opts.volumeLimits ? readLimits(opts.volumeLimits) : undefined;
  if (!limits && (opts.capacityUrl || opts.capacityText)) throw new Error("--capacity-url and --capacity-text only apply with --volume-limits");
  const capacity = limits && capacityTarget(opts.capacityUrl, opts.capacityText);

  const config: WebAccessBenchmarkConfig = {
    ...WEB_ACCESS_BENCHMARK_CONFIG,
    ...(limits ? { ...VOLUME_DEFAULTS, volume: true } : {}),
    ...(opts.attempts ? { attemptsPerTest: opts.attempts } : {}),
    ...(opts.concurrency ? { concurrency: opts.concurrency } : {}),
    ...(opts.providerConcurrency ? { providerConcurrency: opts.providerConcurrency } : {}),
    ...(opts.startRate !== undefined ? { startRate: opts.startRate } : {}),
    ...(opts.delayMs !== undefined ? { delayBetweenRequestsMs: opts.delayMs } : {}),
    ...(opts.noHealthCheck ? {} : { healthCheck: DEFAULT_HEALTH_CHECK })
  };
  const siteGapMs = opts.siteGapMs ?? (limits ? VOLUME_DEFAULTS.siteGapMs : 0);
  if (siteGapMs > 0) config.siteGap = new SiteGap(siteGapMs);

  const notTested: NotTested[] = [];
  if (limits) {
    notTested.push(...active.flatMap((p) => belowLimit(p.name, limits, config.concurrency) ?? []));
    active = active.filter((p) => !notTested.some((n) => n.provider === p.name));
  }
  const seed = opts.seed ?? (limits ? Math.floor(Math.random() * 2 ** 32) : undefined);
  if (seed !== undefined) active = shuffled(active, seed);

  console.log(`\nActive providers (${active.length}): ${active.map((p) => p.name).join(", ") || "none"}`);
  if (skipped.length) console.log(`Skipped: ${skipped.join(", ")}`);
  for (const { provider, reason } of notTested) console.log(`Not tested: ${provider} (${reason})`);
  console.log(
    `Tests: ${tests.length} | attempts: ${config.attemptsPerTest} | concurrency: ${config.concurrency} | provider-concurrency: ${config.providerConcurrency}\n`
  );

  if (active.length === 0) {
    console.error(
      notTested.length > 0
        ? `No provider's plan is known to allow ${config.concurrency} requests at once, so nothing was run.`
        : "No active providers — set at least one provider's API key in .env. See --help."
    );
    process.exitCode = 1;
    return;
  }
  if (tests.length === 0) {
    console.error("No matching tests — check --tests names against .env.example / tests.const.ts.");
    process.exitCode = 1;
    return;
  }

  if (config.healthCheck) {
    const failed = await failingControlPage(active, config.timeoutMs);
    if (failed.length > 0) {
      for (const line of failed) console.error(line);
      console.error(`These providers cannot fetch ${CONTROL_TARGET.url}, so nothing was run. Fix them or leave them out with --providers.`);
      process.exitCode = 1;
      return;
    }
  }

  if (capacity) {
    // One provider at a time: the page must carry one provider's requests, not everyone's.
    for (const provider of active) {
      const reason = await checkCapacity(makeExecutor(provider), capacity, config.concurrency, config.startRate, config.timeoutMs, (message) =>
        console.log(`  ! ${provider.name} ${message}`)
      );
      console.log(`  ${reason ? "✗" : "✓"} ${provider.name} ${reason ?? `capacity check: ${config.concurrency} requests open at once`}`);
      if (reason) notTested.push({ provider: provider.name, planLimit: limits!.get(provider.name)!.limit, reason });
    }
    active = active.filter((p) => !notTested.some((n) => n.provider === p.name));
  }

  const settings: RunSettings = {
    volume: Boolean(limits),
    timeoutMs: config.timeoutMs,
    concurrency: config.concurrency,
    providerConcurrency: config.providerConcurrency,
    delayBetweenRequestsMs: config.delayBetweenRequestsMs,
    startRate: config.startRate || null,
    siteGapMs,
    order: seed === undefined ? "listed" : "random",
    ...(seed === undefined ? {} : { seed }),
    providerOrder: active.map((p) => p.name)
  };
  const context: RunContext = { settings, ...(limits ? { notTested } : {}) };

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outPath = opts.out ?? join("results", `benchmark-${timestamp}.json`);
  const reportPath = opts.reportOut ?? defaultReportPath(outPath);
  // Each finished provider is saved here so a crash late in a long run keeps the providers that
  // completed. The name keeps it from being mistaken for a complete results file.
  const partialPath = outPath.replace(/\.json$/, "") + ".partial.json";

  const runs: ProviderRun[] = new Array(active.length);
  let nextProvider = 0;
  async function providerWorker(): Promise<void> {
    while (nextProvider < active.length) {
      const providerIndex = nextProvider++;
      const provider = active[providerIndex];
      const executor = opts.failuresDir ? makeRecordingExecutor(provider, opts.failuresDir) : makeExecutor(provider);
      const result = await runWebAccessBenchmarkSuite(tests, executor, config, provider.name);
      if (limits) result.planLimit = limits.get(provider.name)!.limit;
      runs[providerIndex] = { provider: provider.name, result };
      saveResultsJSON(runs.filter((run) => run && !run.result.stoppedReason), partialPath, undefined, context);
    }
  }
  const providerWorkers = Math.min(config.providerConcurrency, active.length);
  await Promise.all(Array.from({ length: providerWorkers }, () => providerWorker()));

  const completed = runs.filter((run) => !run.result.stoppedReason);
  const stopped = runs.filter((run) => run.result.stoppedReason);
  for (const { provider, result } of completed) {
    const throttled = result.results.flatMap((r) => r.attempts).filter((a) => /\b429\b/.test(a.errorMessage ?? "")).length;
    if (throttled >= THROTTLE_WARNING) console.warn(`\n${provider} answered 429 on ${throttled} attempts; check its rate limit before publishing.`);
  }
  if (stopped.length > 0) {
    // A stopped provider has no comparable score, so it is saved apart from the results.
    const stoppedPath = outPath.replace(/\.json$/, "") + ".stopped.json";
    saveResultsJSON(stopped, stoppedPath, undefined, { settings });
    if (limits) notTested.push(...stopped.map(({ provider, result }) => ({ provider, planLimit: result.planLimit, reason: result.stoppedReason! })));
    for (const { provider, result } of stopped) {
      console.error(`\n${provider} was stopped after ${result.totalRequests} attempts and is not in the results: ${result.stoppedReason}`);
    }
    console.error(`Fix it, rerun with --providers ${stopped.map((run) => run.provider).join(",")}, then combine the files with "npm run merge".`);
    process.exitCode = 1;
  }
  if (completed.length === 0) {
    console.error("No provider finished; no results were written.");
    rmSync(partialPath, { force: true });
    return;
  }

  const report = formatReport(completed, context, config.timeoutMs);
  console.log("\n=== Comparison ===");
  console.log(report);

  saveResultsJSON(completed, outPath, undefined, context);
  saveComparisonReport(report, reportPath);
  rmSync(partialPath, { force: true });
  console.log(`\nSaved results to ${outPath}`);
  console.log(`Saved report to ${reportPath}`);
  if (opts.failuresDir) console.log(`Failed-attempt evidence (if any) in ${opts.failuresDir}`);
}

let finished = false;
// If the event loop empties while main() is still pending, some attempt never settled. Say so and
// fail, instead of exiting 0 with no results written.
process.on("beforeExit", () => {
  if (finished) return;
  finished = true;
  console.error("Run ended before every attempt settled; no final results were written. See the .partial.json file.");
  process.exitCode = 1;
});

main().then(() => {
  finished = true;
}).catch((e) => {
  finished = true;
  console.error(e instanceof Error ? e.stack : String(e));
  process.exitCode = 1;
});
