import { readFileSync, realpathSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { formatReport, saveComparisonReport, saveResultsJSON, type ProviderRun, type RunContext } from "./format.js";
import type { NotTested, RunSettings, WebAccessBenchmarkResult } from "./types.js";

type SavedProvider = { provider: string } & WebAccessBenchmarkResult;

/** Targets and attempt counts a provider was measured on; equal shapes are comparable. */
function shapeOf(provider: SavedProvider): string {
  return JSON.stringify(provider.results.map((r) => [r.testName, r.url, r.totalAttempts]).sort());
}

/** The settings two files must share. The order differs whenever a provider is run again on its own. */
function comparableSettings({ seed, providerOrder, ...settings }: RunSettings): Omit<RunSettings, "seed" | "providerOrder"> {
  return settings;
}

/** The settings every file was run with. Files from before settings were recorded only combine with each other. */
export function mergeSettings(files: { path: string; settings?: RunSettings }[]): RunSettings | undefined {
  const [first, ...rest] = files;
  for (const file of rest) {
    if (!first.settings !== !file.settings) throw new Error(`${first.path} and ${file.path}: only one of them records its settings`);
    if (!first.settings || !file.settings) continue;
    const a: Record<string, unknown> = comparableSettings(first.settings);
    const b: Record<string, unknown> = comparableSettings(file.settings);
    const different = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => a[key] !== b[key]);
    if (different.length > 0) throw new Error(`${file.path} was run with different settings than ${first.path}: ${different.join(", ")}`);
  }
  return first.settings && comparableSettings(first.settings);
}

/** Providers still without a score once every file is combined, each with the reason from the last file naming it. */
export function mergeNotTested(files: { notTested?: NotTested[] }[], scored: ProviderRun[]): NotTested[] {
  const left = new Map(files.flatMap((file) => file.notTested ?? []).map((entry) => [entry.provider, entry]));
  for (const { provider } of scored) left.delete(provider);
  return [...left.values()];
}

/** Combines provider runs into one result set, refusing anything that would not compare like with like. */
export function mergeRuns(files: { path: string; providers: SavedProvider[] }[]): ProviderRun[] {
  const merged = new Map<string, SavedProvider>();
  let shape: string | undefined;
  for (const { path, providers } of files) {
    for (const provider of providers) {
      const where = `${provider.provider} in ${path}`;
      if (provider.stoppedReason) throw new Error(`${where} was stopped early: ${provider.stoppedReason}`);
      if (merged.has(provider.provider)) throw new Error(`${where} is already in an earlier file`);
      shape ??= shapeOf(provider);
      if (shapeOf(provider) !== shape) throw new Error(`${where} was run on different targets or attempts`);
      merged.set(provider.provider, provider);
    }
  }
  return [...merged.values()].map(({ provider, ...result }) => ({ provider, result }));
}

function main(argv: string[]): void {
  const outIndex = argv.indexOf("--out");
  const out = outIndex >= 0 ? argv[outIndex + 1] : undefined;
  const paths = argv.filter((_, i) => outIndex < 0 || (i !== outIndex && i !== outIndex + 1));
  if (!out || !out.endsWith(".json") || paths.length < 2) {
    throw new Error("Usage: npm run merge -- <results.json> <rerun.json> [...] --out <merged.json>");
  }
  const files = paths.map((path) => {
    const { generatedAt, providers, settings, notTested } = JSON.parse(readFileSync(path, "utf8")) as { generatedAt?: string; providers?: SavedProvider[] } & RunContext;
    if (!Array.isArray(providers)) throw new Error(`${path} is not a results file`);
    return { path, generatedAt, providers, settings, notTested };
  });
  const settings = mergeSettings(files);
  const runs = mergeRuns(files);
  const context: RunContext = { ...(settings ? { settings } : {}), ...(settings?.volume ? { notTested: mergeNotTested(files, runs) } : {}) };
  const report = formatReport(runs, context);
  const sources = files.map((f) => ({
    file: basename(f.path),
    generatedAt: f.generatedAt,
    providers: f.providers.map((p) => p.provider),
    ...(f.settings ? { seed: f.settings.seed, providerOrder: f.settings.providerOrder } : {})
  }));
  saveResultsJSON(runs, out, sources, context);
  saveComparisonReport(report, out.replace(/\.json$/, ".txt"));
  console.log(report.split("\n\n")[0]);
  console.log(`\nSaved ${runs.length} providers to ${out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
