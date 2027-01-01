import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isRouter } from "./routers.js";
import type { NotTested, PlanLimit, RunSettings, WebAccessAggregatedResult, WebAccessBenchmarkResult } from "./types.js";

export interface ProviderRun {
  provider: string;
  result: WebAccessBenchmarkResult;
}

/** One file a merged result set was built from. */
export interface MergeSource {
  file: string;
  generatedAt?: string;
  providers: string[];
  seed?: number;
  providerOrder?: string[];
}

/** What a results file records besides the scores. Files from before January 2027 have neither field. */
export interface RunContext {
  settings?: RunSettings;
  /** Volume pass only. */
  notTested?: NotTested[];
}

const pct = (n: number): string => `${(n * 100).toFixed(1)}%`;
const secs = (ms: number): string => `${(ms / 1000).toFixed(2)}s`;
const P75 = 0.75;
export const NO_SUCCESSFUL_PROVIDER_LATENCY_MS = 90_000;

function nearestRank(values: readonly number[], percentile: number): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * percentile) - 1];
}

function successfulLatencyMs(result: WebAccessAggregatedResult): number | undefined {
  return nearestRank(
    result.attempts.filter((attempt) => attempt.success).map((attempt) => attempt.latencyMs),
    P75
  );
}

function successfulLatenciesByTest(results: readonly WebAccessBenchmarkResult[]): Map<string, number[]> {
  return results.flatMap((result) => result.results).reduce((latenciesByTest, result) => {
    const latency = successfulLatencyMs(result);
    if (latency === undefined) return latenciesByTest;
    const latencies = latenciesByTest.get(result.testName) ?? [];
    latencies.push(latency);
    latenciesByTest.set(result.testName, latencies);
    return latenciesByTest;
  }, new Map<string, number[]>());
}

export type ResolvedLatencySource = "successful attempts" | "successful providers" | "timeout";

export interface ResolvedLatency {
  latencyMs: number;
  source: ResolvedLatencySource;
}

export function resolveComparisonLatency(
  result: WebAccessAggregatedResult,
  peerSuccessfulLatencies: readonly number[] = [],
  noSuccessfulProviderLatencyMs = NO_SUCCESSFUL_PROVIDER_LATENCY_MS
): ResolvedLatency {
  const successfulLatency = successfulLatencyMs(result);
  if (successfulLatency !== undefined) return { latencyMs: successfulLatency, source: "successful attempts" };

  const peerLatency = nearestRank(peerSuccessfulLatencies, P75);
  if (peerLatency !== undefined) return { latencyMs: peerLatency, source: "successful providers" };

  return { latencyMs: noSuccessfulProviderLatencyMs, source: "timeout" };
}

export function comparisonLatencyMs(
  result: WebAccessAggregatedResult,
  peerSuccessfulLatencies: readonly number[] = [],
  noSuccessfulProviderLatencyMs = NO_SUCCESSFUL_PROVIDER_LATENCY_MS
): number {
  return resolveComparisonLatency(result, peerSuccessfulLatencies, noSuccessfulProviderLatencyMs).latencyMs;
}

export function comparisonAverageLatencyMs(
  result: WebAccessBenchmarkResult,
  comparisonResults: readonly WebAccessBenchmarkResult[] = [result],
  noSuccessfulProviderLatencyMs = NO_SUCCESSFUL_PROVIDER_LATENCY_MS
): number {
  const latenciesByTest = successfulLatenciesByTest(comparisonResults);
  const latencies = result.results.map((target) =>
    comparisonLatencyMs(target, latenciesByTest.get(target.testName), noSuccessfulProviderLatencyMs)
  );
  return latencies.reduce((sum, latency) => sum + latency, 0) / Math.max(latencies.length, 1);
}

function padRow(cells: string[], widths: number[]): string {
  return cells.map((c, i) => c.padEnd(widths[i])).join(" | ");
}

const ROUTER_HEADING = "Routers (listed separately, not ranked)";

/** Results that set the latency of a failed target. A router's successes are left out so it cannot move another provider's score. */
function latencyPeers(runs: readonly ProviderRun[]): WebAccessBenchmarkResult[] {
  return runs.filter((run) => !isRouter(run.provider)).map((run) => run.result);
}

/** Leaderboard sorted by overall success rate, with routers in their own section below it. */
export function formatComparisonTable(runs: ProviderRun[], noSuccessfulProviderLatencyMs = NO_SUCCESSFUL_PROVIDER_LATENCY_MS): string {
  const peers = latencyPeers(runs);
  const ranked = runs.filter((run) => !isRouter(run.provider));
  const routers = runs.filter((run) => isRouter(run.provider));
  return [
    ...(ranked.length ? [formatTable(ranked, peers, noSuccessfulProviderLatencyMs)] : []),
    ...(routers.length ? [`${ROUTER_HEADING}\n${formatTable(routers, peers, noSuccessfulProviderLatencyMs)}`] : [])
  ].join("\n\n");
}

function formatTable(
  runs: readonly ProviderRun[],
  comparisonResults: readonly WebAccessBenchmarkResult[],
  noSuccessfulProviderLatencyMs: number
): string {
  const header = ["Provider", "Success Rate", "Latency Score", "Requests"];
  const rows = [...runs]
    .sort((a, b) => b.result.overallSuccessRate - a.result.overallSuccessRate)
    .map((r) => {
      const avgLatency = comparisonAverageLatencyMs(r.result, comparisonResults, noSuccessfulProviderLatencyMs);
      return [
        r.result.stoppedReason ? `${r.provider} (incomplete)` : r.provider,
        pct(r.result.overallSuccessRate),
        secs(avgLatency),
        `${r.result.successfulRequests}/${r.result.totalRequests}`
      ];
    });

  return renderTable(header, rows, outageNotes(runs));
}

function outageNotes(runs: readonly ProviderRun[]): string[] {
  return runs
    .filter((run) => run.result.discardedAttempts?.length)
    .map((run) => `${run.provider}: ${run.result.discardedAttempts!.length} attempts made again after an outage`);
}

function renderTable(header: string[], rows: string[][], notes: string[]): string {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i].length)));
  const divider = widths.map((w) => "-".repeat(w)).join("-+-");
  return [padRow(header, widths), divider, ...rows.map((row) => padRow(row, widths)), ...(notes.length ? ["", ...notes] : [])].join("\n");
}

const planLimitText = (limit: PlanLimit | undefined): string => (limit === undefined ? "Unknown" : limit === "none" ? "No limit" : String(limit));

/** The volume pass's own table. Its rates are never combined with the main score. */
export function formatVolumeTable(
  runs: ProviderRun[],
  notTested: readonly NotTested[],
  concurrency: number,
  noSuccessfulProviderLatencyMs = NO_SUCCESSFUL_PROVIDER_LATENCY_MS
): string {
  const comparisonResults = latencyPeers(runs);
  const header = ["Provider", "Success Rate", "Latency Score", "Requests", "Plan Limit", "Avg Open"];
  const row = ({ provider, result }: ProviderRun): string[] => [
    provider,
    pct(result.overallSuccessRate),
    secs(comparisonAverageLatencyMs(result, comparisonResults, noSuccessfulProviderLatencyMs)),
    `${result.successfulRequests}/${result.totalRequests}`,
    planLimitText(result.planLimit),
    result.averageInFlight?.toFixed(1) ?? "-"
  ];
  const section = (router: boolean): string[] => {
    const scored = runs.filter((run) => isRouter(run.provider) === router);
    const unscored = notTested.filter(({ provider }) => isRouter(provider) === router);
    if (!scored.length && !unscored.length) return [];
    const rows = [
      ...scored.sort((a, b) => b.result.overallSuccessRate - a.result.overallSuccessRate).map(row),
      ...unscored.map(({ provider, planLimit }) => [provider, "Not tested", "-", "-", planLimitText(planLimit), "-"])
    ];
    const notes = [...outageNotes(scored), ...unscored.map(({ provider, reason }) => `${provider}: not tested, ${reason}`)];
    return ["", ...(router ? [ROUTER_HEADING] : []), renderTable(header, rows, notes)];
  };
  return [
    `Volume pass: ${concurrency} requests at once. Separate from the main score.`,
    ...section(false),
    ...section(true)
  ].join("\n");
}

/** Per-test breakdown for a single provider. */
export function formatProviderSummary(
  run: ProviderRun,
  comparisonResults: readonly WebAccessBenchmarkResult[] = [run.result],
  noSuccessfulProviderLatencyMs = NO_SUCCESSFUL_PROVIDER_LATENCY_MS
): string {
  const latenciesByTest = successfulLatenciesByTest(comparisonResults);
  const lines = [
    `\n${run.provider} — ${pct(run.result.overallSuccessRate)} over ${run.result.totalRequests} requests`,
    `  ${"Success".padStart(6)}  ${"Resolved latency".padStart(16)}  ${"Source".padEnd(20)}  Target`
  ];
  for (const test of [...run.result.results].sort((a, b) => b.successRate - a.successRate)) {
    const errs = test.errors.length ? `  [${test.errors.join("; ")}]` : "";
    const resolvedLatency = resolveComparisonLatency(test, latenciesByTest.get(test.testName), noSuccessfulProviderLatencyMs);
    lines.push(
      `  ${pct(test.successRate).padStart(6)}  ${secs(resolvedLatency.latencyMs).padStart(16)}  ${resolvedLatency.source.padEnd(20)}  ${test.testName}${errs}`
    );
  }
  return lines.join("\n");
}

export function formatComparisonReport(
  runs: ProviderRun[],
  noSuccessfulProviderLatencyMs = NO_SUCCESSFUL_PROVIDER_LATENCY_MS
): string {
  const comparisonResults = latencyPeers(runs);
  return [
    formatComparisonTable(runs, noSuccessfulProviderLatencyMs),
    ...runs.map((run) => formatProviderSummary(run, comparisonResults, noSuccessfulProviderLatencyMs))
  ].join("\n");
}

/** The report for a run or a stored file: the volume table for a volume pass, the main one for everything else. */
export function formatReport(runs: ProviderRun[], { settings, notTested = [] }: RunContext, noSuccessfulProviderLatencyMs = NO_SUCCESSFUL_PROVIDER_LATENCY_MS): string {
  if (!settings?.volume) return formatComparisonReport(runs, noSuccessfulProviderLatencyMs);
  const comparisonResults = latencyPeers(runs);
  return [
    formatVolumeTable(runs, notTested, settings.concurrency, noSuccessfulProviderLatencyMs),
    ...runs.map((run) => formatProviderSummary(run, comparisonResults, noSuccessfulProviderLatencyMs))
  ].join("\n");
}

function writeOutput(outPath: string, contents: string): void {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, contents);
}

export function saveComparisonReport(report: string, outPath: string): void {
  writeOutput(outPath, report);
}

/** Persist the full structured results (every attempt) for later analysis. */
export function saveResultsJSON(runs: ProviderRun[], outPath: string, mergedFrom?: MergeSource[], context: RunContext = {}): void {
  const payload = {
    generatedAt: new Date().toISOString(),
    ...(mergedFrom ? { mergedFrom } : {}),
    ...context,
    providers: runs.map((r) => ({ provider: r.provider, ...r.result }))
  };
  writeOutput(outPath, JSON.stringify(payload, null, 2));
}
