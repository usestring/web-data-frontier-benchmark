import { readFileSync } from "node:fs";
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
  const runs = mergeRuns(paths.map((path) => ({ path, providers: JSON.parse(readFileSync(path, "utf8")).providers })));
  const report = formatComparisonReport(runs);
  saveResultsJSON(runs, out);
  saveComparisonReport(report, out.replace(/\.json$/, ".txt"));
  console.log(report.split("\n\n")[0]);
  console.log(`\nSaved ${runs.length} providers to ${out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
