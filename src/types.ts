import type { HealthCheckConfig } from "./health.js";
import type { SiteGap } from "./pacing.js";

/**
 * Who throttled a request. "account": it went over the limit of the plan we hold. "provider": the provider limited us
 * for its own reasons, within our plan. "target": the site answered 429. "unclear": a 429 whose source the provider's
 * API does not identify.
 */
export type Throttle = "account" | "provider" | "target" | "unclear";

/** A web access / scrape API provider the benchmark can exercise. */
export interface Provider {
  /** Short identifier, used on the CLI (`--providers`) and in output. */
  name: string;
  /** Env vars that must all be present for the provider to be considered active. */
  envKeys: string[];
  /** Fetch the URL through the provider and return its raw body + the upstream status code. */
  fetch(url: string, opts: ProviderFetchOptions): Promise<ProviderFetchResult>;
}

export interface ProviderFetchOptions {
  timeoutMs: number;
  signal: AbortSignal;
}

export interface ProviderFetchResult {
  body: string;
  statusCode: number;
  /** The provider's own request/trace id for this call, when its API returns one. Used only for diagnostics. */
  traceId?: string;
  /** Set when the answer names who throttled the request. A plain 429 in `statusCode` is taken as the target's. */
  throttle?: Throttle;
}

/** Test configuration for web access benchmarks */
export interface WebAccessTestConfig {
  name: string;
  url: string;
  /** Text that must appear in the response body for success */
  containsText?: string;
  antibot?: string;
  /** Editorial grouping of the suite by the kind of data behind the URL. */
  industry?: string;
}

/** Result of a single benchmark attempt */
export interface AttemptResult {
  success: boolean;
  latencyMs: number;
  errorMessage?: string;
  /** Provider request/trace id; recorded on failed attempts when the run uses `--failures-dir`. */
  traceId?: string;
  /** Who throttled the request, when it was throttled. */
  throttle?: Throttle;
  /** When the request was sent. */
  startedAt?: string;
}

/** A failure left out of the score because the provider was not answering at all. */
export interface DiscardedAttempt extends AttemptResult {
  testName: string;
}

/** Aggregated results for a web access test */
export interface WebAccessAggregatedResult {
  testName: string;
  url: string;
  totalAttempts: number;
  successCount: number;
  successRate: number;
  avgLatencyMs: number;
  minLatencyMs: number;
  maxLatencyMs: number;
  errors: string[];
  attempts: AttemptResult[];
}

/** Full web access benchmark suite results */
export interface WebAccessBenchmarkResult {
  durationMs: number;
  totalRequests: number;
  successfulRequests: number;
  overallSuccessRate: number;
  results: WebAccessAggregatedResult[];
  /** Failures from outages the provider recovered from. Each was made again, and only the new attempt counts. */
  discardedAttempts?: DiscardedAttempt[];
  /** Why this run has no comparable score: the provider stopped answering, or a volume pass was void. */
  stoppedReason?: string;
  /** Average number of requests open at once, from the first request sent to the last one finished. */
  averageInFlight?: number;
  /** Volume pass only: how many requests at once the plan we ran on allows. */
  planLimit?: PlanLimit;
}

/** Requests at once a plan allows; "none" when the plan has no such limit. */
export type PlanLimit = number | "none";

/** A provider left without a score in a volume pass. */
export interface NotTested {
  provider: string;
  planLimit?: PlanLimit;
  reason: string;
}

/** How a run was made. Files are only comparable when everything except the seed and the order it gave is equal. */
export interface RunSettings {
  volume: boolean;
  timeoutMs: number;
  concurrency: number;
  providerConcurrency: number;
  delayBetweenRequestsMs: number;
  /** Requests added per second at the start; null when all start together. */
  startRate: number | null;
  siteGapMs: number;
  order: "listed" | "random";
  seed?: number;
  providerOrder?: string[];
}

/** Benchmark suite configuration */
export interface WebAccessBenchmarkConfig {
  attemptsPerTest: number;
  timeoutMs: number;
  /** Parallel requests made within a single provider's run. */
  concurrency: number;
  /** How many providers to benchmark simultaneously. */
  providerConcurrency: number;
  delayBetweenRequestsMs: number;
  /** Tell a provider outage from blocked targets. Off unless set; the CLI sets it. */
  healthCheck?: HealthCheckConfig;
  /** Requests opened per second until `concurrency` are open. All at once when unset. */
  startRate?: number;
  /** Minimum time between requests to one site. Pass the same object to every provider's run to share it. */
  siteGap?: SiteGap;
  /** Score this as a volume pass: a request over our own plan's limit voids it. */
  volume?: boolean;
}

/** Function that executes a single request and returns the result */
export type RequestExecutorFn = (test: WebAccessTestConfig, timeoutMs: number, attemptIndex?: number) => Promise<AttemptResult>;
