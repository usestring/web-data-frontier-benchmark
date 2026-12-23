import type { AttemptResult, RequestExecutorFn, WebAccessTestConfig } from "./types.js";

/** A page no provider is blocked on, so failing to fetch it means the provider itself is not working for us. */
export const CONTROL_TARGET: WebAccessTestConfig = {
  name: "control",
  url: "https://example.com/",
  containsText: "Example Domain"
};

export interface HealthCheckConfig {
  /** Failures in a row, of any kind, before the control page is fetched. */
  streak: number;
  /** Distinct targets the streak must cover, so one hard target does not trigger a check. */
  targets: number;
  /** Trailing failures that trigger a check when the run ends. */
  trailing: number;
  /** Waits before each retry of the control page after it fails. The run stops when all are used. */
  retryDelaysMs: number[];
  /** Outages a provider may recover from in one run before it is stopped. */
  maxRecoveries: number;
}

export const DEFAULT_HEALTH_CHECK: HealthCheckConfig = {
  streak: 15,
  targets: 3,
  trailing: 5,
  retryDelaysMs: [60_000, 120_000, 240_000, 480_000],
  maxRecoveries: 5
};

export type ControlOutcome = "healthy" | "recovered" | "down";

/**
 * Fetches the control page through the provider. One immediate retry absorbs a single unlucky request.
 * "recovered" means it failed twice and then worked after a wait, so attempts made in between are not
 * evidence about their targets.
 */
export async function checkProvider(
  execute: RequestExecutorFn,
  timeoutMs: number,
  config: HealthCheckConfig,
  log: (message: string) => void,
  sleep: (ms: number) => Promise<void>
): Promise<{ outcome: ControlOutcome; lastError?: string }> {
  let last: AttemptResult | undefined;
  for (let i = 0; i < 2; i++) {
    last = await execute(CONTROL_TARGET, timeoutMs, 0);
    if (last.success) return { outcome: "healthy" };
  }
  for (const delayMs of config.retryDelaysMs) {
    log(`control page failed (${last?.errorMessage}); waiting ${Math.round(delayMs / 1000)}s`);
    await sleep(delayMs);
    last = await execute(CONTROL_TARGET, timeoutMs, 0);
    if (last.success) return { outcome: "recovered" };
  }
  return { outcome: "down", lastError: last?.errorMessage };
}
