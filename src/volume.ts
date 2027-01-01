import { readFileSync } from "node:fs";
import { startPaced } from "./pacing.js";
import type { NotTested, PlanLimit, RequestExecutorFn, WebAccessTestConfig } from "./types.js";

/** Defaults for a volume pass; every one can be changed on the command line. */
export const VOLUME_DEFAULTS = { concurrency: 25, providerConcurrency: 1, startRate: 5, siteGapMs: 1_000, delayBetweenRequestsMs: 0 };

/** One entry of the limits file: what the plan we hold with a provider allows, and how we know. */
export interface ProviderLimit {
  provider: string;
  /** Requests at once, or "none" when the plan sets no limit. Convert a per-second or per-minute limit first. */
  limit: PlanLimit;
  source: string;
  /** Day it was checked, YYYY-MM-DD. */
  date: string;
}

export function parseLimits(text: string): Map<string, ProviderLimit> {
  const entries: unknown = JSON.parse(text);
  if (!Array.isArray(entries)) throw new Error("The limits file must be a JSON array");
  const limits = new Map<string, ProviderLimit>();
  for (const entry of entries as ProviderLimit[]) {
    const where = `Limits file, ${JSON.stringify(entry)}`;
    if (typeof entry?.provider !== "string" || !entry.provider) throw new Error(`${where}: provider is missing`);
    if (entry.limit !== "none" && !(Number.isInteger(entry.limit) && entry.limit > 0)) throw new Error(`${where}: limit must be a whole number or "none"`);
    if (typeof entry.source !== "string" || !entry.source) throw new Error(`${where}: source is missing`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date ?? "")) throw new Error(`${where}: date must be YYYY-MM-DD`);
    if (limits.has(entry.provider)) throw new Error(`${where}: provider is listed twice`);
    limits.set(entry.provider, entry);
  }
  return limits;
}

export const readLimits = (path: string): Map<string, ProviderLimit> => parseLimits(readFileSync(path, "utf8"));

/** Why a provider cannot be tested at this size on our plan, or undefined when it can. */
export function belowLimit(provider: string, limits: Map<string, ProviderLimit>, concurrency: number): NotTested | undefined {
  const planLimit = limits.get(provider)?.limit;
  if (planLimit === undefined) return { provider, reason: "our plan's limit is not known" };
  if (planLimit !== "none" && planLimit < concurrency) return { provider, planLimit, reason: `our plan allows ${planLimit} at once` };
  return undefined;
}

/** A slow page, and text that only the page itself contains. */
export function capacityTarget(url: string | undefined, containsText: string | undefined): WebAccessTestConfig {
  if (!url || !containsText) throw new Error("A volume pass needs --capacity-url and --capacity-text");
  if (/(^|\.)example\.(com|net|org)$/.test(new URL(url).hostname)) {
    throw new Error("The capacity check opens many requests at once, so --capacity-url must be a page you host, not example.com");
  }
  return { name: "capacity", url, containsText };
}

/**
 * Opens `concurrency` requests to a slow page through one provider. Returns why the check failed, or undefined when
 * every request returned the page and all of them were open together.
 */
export async function checkCapacity(
  execute: RequestExecutorFn,
  target: WebAccessTestConfig,
  concurrency: number,
  startRate: number | undefined,
  timeoutMs: number,
  warn: (message: string) => void = () => {}
): Promise<string | undefined> {
  const requests = await startPaced(concurrency, startRate, async (i) => {
    // A different address each time, so no provider can answer two requests with one fetch.
    const url = new URL(target.url);
    url.searchParams.set("request", String(i + 1));
    const sentAt = Date.now();
    const result = await execute({ ...target, url: url.href }, timeoutMs, i);
    return { ...result, sentAt, doneAt: Date.now() };
  });
  const failed = requests.filter((r) => !r.success);
  if (failed.length > 0) {
    return `capacity check: ${concurrency - failed.length} of ${concurrency} requests returned the page (${failed[0].errorMessage})`;
  }
  if (requests.some((r) => r.throttle === "account")) return "capacity check: our plan's limit held requests back";
  if (Math.min(...requests.map((r) => r.doneAt)) <= Math.max(...requests.map((r) => r.sentAt))) {
    return `capacity check: the page answered before all ${concurrency} requests were open`;
  }
  // A provider that queues most of the requests returns every page, but the typical one takes far longer than the
  // fastest. A few slow ones prove nothing: providers also retry a slow page on their own, even at 2 requests at once.
  const latencies = requests.map((r) => r.latencyMs).sort((a, b) => a - b);
  const [fastest, median, slowest] = [latencies[0], latencies[latencies.length >> 1], latencies[latencies.length - 1]];
  if (median > 2 * fastest) return "capacity check: most requests took over twice as long as the fastest, as if queued";
  if (slowest > 1.5 * fastest) {
    warn(`the slowest request took ${(slowest / fastest).toFixed(1)} times as long as the fastest; check that our plan is not queueing a few`);
  }
  return undefined;
}
