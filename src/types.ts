import type { HealthCheckConfig } from "./health.js";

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
  /** Set when the run was cut short because the provider stopped answering. Its score is not comparable. */
  stoppedReason?: string;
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
}

/** Function that executes a single request and returns the result */
export type RequestExecutorFn = (test: WebAccessTestConfig, timeoutMs: number, attemptIndex?: number) => Promise<AttemptResult>;
