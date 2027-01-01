import axios from "axios";
import type { Throttle } from "../types.js";

/** Returns the env var or throws — providers are only invoked once their keys are confirmed present. */
export function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`Missing required env var ${key}`);
  return value;
}

/** Builds the value on first access and caches it — defers env reads / client creation until run time. */
export function lazy<T>(factory: () => T): () => T {
  let cached: T;
  let built = false;
  return () => {
    if (!built) {
      cached = factory();
      built = true;
    }
    return cached;
  };
}

/** Uniform error text: surface the upstream HTTP status when axios has one, otherwise the raw message. */
export function httpErrorMessage(provider: string, e: unknown): string {
  if (axios.isAxiosError(e) && e.response?.status) {
    return `${provider} request failed with status ${e.response.status}`;
  }
  return `Error making ${provider} request: ${e instanceof Error ? e.message : String(e)}`;
}

/** Reads one response header from an axios response (or error response), if present. */
export function headerValue(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== "object") return undefined;
  const value = (headers as Record<string, unknown>)[name.toLowerCase()];
  return typeof value === "string" && value ? value : undefined;
}

/** A provider API's own HTTP answer, as the throttle signals read it. */
export interface ApiAnswer {
  status: number;
  headers?: unknown;
  data?: unknown;
}

/** Says who throttled a request, from a signal that provider documents. `undefined` means the answer does not say. */
export type ThrottleSignal = (answer: ApiAnswer) => Throttle | undefined;

/** For APIs whose own 429 only ever means our plan's limit: they report a target's status some other way. */
export const own429IsPlanLimit: ThrottleSignal = ({ status }) => (status === 429 ? "account" : undefined);

/** The answer body as an object, whether the client parsed it or left it as JSON text. */
export function bodyFields(data: unknown): Record<string, unknown> {
  let value = data;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** The HTTP answer behind an error from axios, an adapter or the Browserbase SDK, when there was one. */
function answerOf(e: unknown): ApiAnswer | undefined {
  if (e instanceof Error && "response" in e) return e.response as ApiAnswer | undefined;
  if (e instanceof Error && "status" in e && typeof e.status === "number") return { status: e.status };
  return undefined;
}

/**
 * The error an adapter throws: the uniform message, plus who throttled the request when it was throttled.
 * A 429 the signal cannot explain is "unclear", never a guess.
 */
export function requestError(provider: string, e: unknown, signal?: ThrottleSignal): Error & { throttle?: Throttle } {
  const answer = answerOf(e);
  const throttle = answer && (signal?.(answer) ?? (answer.status === 429 ? "unclear" : undefined));
  return Object.assign(new Error(httpErrorMessage(provider, e)), throttle ? { throttle } : {});
}
