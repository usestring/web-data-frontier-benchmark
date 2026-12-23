import { readFileSync, realpathSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { formatComparisonReport, saveComparisonReport, saveResultsJSON, type ProviderRun } from "./format.js";
import type { WebAccessBenchmarkResult } from "./types.js";

type SavedProvider = { provider: string } & WebAccessBenchmarkResult;

/** Targets and attempt counts a provider was measured on; equal shapes are comparable. */
function shapeOf(provider: SavedProvider): string {
  return JSON.stringify(provider.results.map((r) => [r.testName, r.url, r.totalAttempts]).sort());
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
    const { generatedAt, providers } = JSON.parse(readFileSync(path, "utf8")) as { generatedAt?: string; providers?: SavedProvider[] };
    if (!Array.isArray(providers)) throw new Error(`${path} is not a results file`);
    return { path, generatedAt, providers };
  });
  const runs = mergeRuns(files);
  const report = formatComparisonReport(runs);
  const sources = files.map((f) => ({ file: basename(f.path), generatedAt: f.generatedAt, providers: f.providers.map((p) => p.provider) }));
  saveResultsJSON(runs, out, sources);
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
