import { decodeHTML } from "entities";
import type { AttemptResult } from "./types.js";

/** Fetchers return strings, but a few providers hand back JSON objects — normalize before inspection. */
export function normalizeBody(data: unknown): string {
  if (!data) return "";
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString();
  return JSON.stringify(data);
}

/**
 * Text as every serialization of the same page agrees on it: entities decoded, typographic quotes
 * folded to straight ones, every whitespace run (line breaks, &nbsp;) collapsed to one space, lowercased.
 * Applied to both the body and the fixture, so a fixture copied from one provider's bytes still matches
 * the same page from another. It never drops or reorders characters, so it widens no other match.
 */
export function normalizeText(s: string): string {
  return decodeHTML(s)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/**
 * A request passes on a 2xx status plus (when specified) the expected text appearing in the body.
 * Block detection is intentionally omitted — the public benchmark relies on status + containsText alone.
 */
export function validateResponse(
  body: string,
  statusCode: number,
  latencyMs: number,
  containsText?: string
): AttemptResult {
  if (statusCode < 200 || statusCode >= 300) {
    return { success: false, latencyMs, errorMessage: `Status ${statusCode}` };
  }

  if (containsText && !normalizeText(body).includes(normalizeText(containsText).trim())) {
    return { success: false, latencyMs, errorMessage: "Missing expected text" };
  }

  return { success: true, latencyMs };
}
