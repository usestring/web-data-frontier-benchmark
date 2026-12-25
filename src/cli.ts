import "dotenv/config";
import { extname, join } from "node:path";
import { rmSync } from "node:fs";
import { formatComparisonReport, saveComparisonReport, saveResultsJSON, type ProviderRun } from "./format.js";
import { PROVIDERS } from "./providers/index.js";
import { makeRecordingExecutor } from "./failures.js";
import { CONTROL_TARGET, DEFAULT_HEALTH_CHECK } from "./health.js";
import { makeExecutor, runWebAccessBenchmarkSuite } from "./runner.js";
import { WEB_ACCESS_BENCHMARK_CONFIG, WEB_ACCESS_SUITES } from "./tests.const.js";
import type { Provider, WebAccessBenchmarkConfig, WebAccessTestConfig } from "./types.js";

const DEFAULT_SUITE = "default";

interface CliOptions {
  providers?: string[];
  suite?: string;
  tests?: string[];
  attempts?: number;
  concurrency?: number;
  providerConcurrency?: number;
  out?: string;
  reportOut?: string;
  failuresDir?: string;
  noHealthCheck?: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = (): string => argv[++i];
    switch (arg) {
      case "--providers":
        opts.providers = next().split(",").map((s) => s.trim()).filter(Boolean);
        break;
      case "--suite":
        opts.suite = next().trim();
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
  --suite <name>       Target suite to draw from: ${Object.keys(WEB_ACCESS_SUITES).join(", ")} (default: ${DEFAULT_SUITE})
  --tests <a,b>        Only run these test fixtures by name (default: all in the suite)
  --attempts <n>       Attempts per test (default: ${WEB_ACCESS_BENCHMARK_CONFIG.attemptsPerTest})
  --concurrency <n>    Parallel requests per provider (default: ${WEB_ACCESS_BENCHMARK_CONFIG.concurrency})
  --provider-concurrency <n>  Providers to benchmark at once (default: ${WEB_ACCESS_BENCHMARK_CONFIG.providerConcurrency})
  --out <file>         Results JSON path (default: results/benchmark-<timestamp>.json)
  --report-out <file>  Rendered report path (default: the results path with a .txt extension)
  --failures-dir <dir> Keep evidence for every failed attempt: <dir>/<provider>/<test>-<attempt>.{html,txt}
                       (body as scored, capped at 2 MB) plus a .json sidecar (status, latency, error, trace id)
  --no-health-check    Never check whether a failing provider is down (default: check, wait and redo; if it
                       stays down, stop it, leave it out of the results and exit 1)
  -h, --help           Show this help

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

function selectTests(suite: WebAccessTestConfig[], opts: CliOptions): WebAccessTestConfig[] {
  if (!opts.tests) return suite;
  const wanted = new Set(opts.tests.map((t) => t.toLowerCase()));
  return suite.filter((t) => wanted.has(t.name.toLowerCase()));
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

  const { active, skipped } = selectProviders(opts);
  const suiteName = opts.suite ?? DEFAULT_SUITE;
  const suite = Object.hasOwn(WEB_ACCESS_SUITES, suiteName) ? WEB_ACCESS_SUITES[suiteName] : undefined;
  if (!suite) {
    console.error(`Unknown suite "${suiteName}" — choose one of: ${Object.keys(WEB_ACCESS_SUITES).join(", ")}`);
    process.exitCode = 1;
    return;
  }
  const tests = selectTests(suite, opts);

  const config: WebAccessBenchmarkConfig = {
    ...WEB_ACCESS_BENCHMARK_CONFIG,
    ...(opts.attempts ? { attemptsPerTest: opts.attempts } : {}),
    ...(opts.concurrency ? { concurrency: opts.concurrency } : {}),
    ...(opts.providerConcurrency ? { providerConcurrency: opts.providerConcurrency } : {}),
    ...(opts.noHealthCheck ? {} : { healthCheck: DEFAULT_HEALTH_CHECK })
  };

  console.log(`\nActive providers (${active.length}): ${active.map((p) => p.name).join(", ") || "none"}`);
  if (skipped.length) console.log(`Skipped: ${skipped.join(", ")}`);
  console.log(
    `Suite: ${suiteName} | tests: ${tests.length} | attempts: ${config.attemptsPerTest} | concurrency: ${config.concurrency} | provider-concurrency: ${config.providerConcurrency}\n`
  );

  if (active.length === 0) {
    console.error("No active providers — set at least one provider's API key in .env. See --help.");
    process.exitCode = 1;
    return;
  }
  if (tests.length === 0) {
    console.error("No matching tests — check --tests names against the selected --suite in tests.const.ts.");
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
      runs[providerIndex] = { provider: provider.name, result };
      saveResultsJSON(runs.filter((run) => run && !run.result.stoppedReason), partialPath);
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
    saveResultsJSON(stopped, stoppedPath);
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

  const report = formatComparisonReport(completed, config.timeoutMs);
  console.log("\n=== Comparison ===");
  console.log(report);

  saveResultsJSON(completed, outPath);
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
