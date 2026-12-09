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
 * The text of a page, as every way of serializing that page agrees on it. The same page comes back as
 * raw server HTML from some providers and as browser-serialized DOM from others, and the two spell
 * one character differently (`&#x27;` vs `'`, `&gt;` vs `>`, `&nbsp;` vs a space) and wrap lines in
 * different places. Decoding entities, folding typographic quotes and collapsing whitespace makes a
 * fixture match the page, not one provider's bytes. Tags stay: text in a `<title>`, an attribute or
 * an inline JSON block still counts, as it did with the plain substring check.
 */
export function pageText(html: string): string {
  return decodeHTML(html)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/** Characters that join words inside URLs, query strings and slugs (`/jobs/software-engineer?q=a+b`). */
const JOINERS = "\\-_/=&?#%+.:";

/**
 * What may stand between two words of a fixture whose own separator is space or punctuation: any run
 * of characters that are neither letters nor digits (spaces, punctuation, symbols, a decoded entity),
 * of whole inline tags (`<b>`, `</span>`), and of URL joiners next to whitespace (` - `, `& `). A
 * joiner between two letters is a URL or a slug, not text: a block page echoing
 * `/jobs/software-engineer` must not pass for "Software Engineer". Each branch starts on its own
 * characters, so a match never backtracks through more than one way of reading a gap.
 */
const TEXT_GAP = `(?:[^\\p{L}\\p{N}<${JOINERS}]|[${JOINERS}](?:(?<=\\s.)|(?=\\s))|<[^<>]{0,300}>)+`;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\\-]/g, "\\$&");

/** The gap allowed between two words, from what separates them in the fixture. */
function gapFor(sep: string): string {
  if (/^[-\u2010\u2011\u2013\u2014]+$/.test(sep)) return "[-\\u2010\\u2011\\u2013\\u2014\\s]{1,3}"; // Type-C, Type C
  if (/^'+$/.test(sep)) return "'";                                                               // Men's
  if (new RegExp(`^[${JOINERS}]+$`).test(sep)) return escape(sep);                               // 1.5, 24/7
  return TEXT_GAP;
}

/**
 * A fixture's text as a regular expression over `pageText`: its words in order, each pair separated
 * by the gap its own separator allows (gapFor). `Men&#x27;s Shoes | adidas US` then matches
 * `Men's Shoes | adidas US`, the same with a typographic apostrophe and dash, and
 * `<span>Men's</span> Shoes | adidas US` alike, while every word must still be there, in order. Anything the old plain substring check
 * matched, this matches too.
 */
export function textPattern(text: string): RegExp | null {
  const parts = pageText(text).split(/([\p{L}\p{N}]+)/u);
  const words: string[] = [];
  const gaps: string[] = [];
  for (let k = 1; k < parts.length; k += 2) {
    if (words.length) gaps.push(gapFor(parts[k - 1]));
    words.push(escape(parts[k]));
  }
  if (!words.length) return null;
  return new RegExp(words.map((w, k) => (k ? gaps[k - 1] : "") + w).join(""), "iu");
}

/**
 * A request passes on a 2xx status plus (when specified) the expected text, or text matching the
 * expected pattern, appearing in the page. Both are checked against `pageText`: the text through
 * `textPattern`, so markup encoding and punctuation between its words never decide a result. Block
 * detection is intentionally omitted: the public benchmark relies on status + content alone.
 */
export function validateResponse(
  body: string,
  statusCode: number,
  latencyMs: number,
  containsText?: string,
  containsPattern?: string
): AttemptResult {
  if (statusCode < 200 || statusCode >= 300) {
    return { success: false, latencyMs, errorMessage: `Status ${statusCode}` };
  }

  if (!containsText && !containsPattern) return { success: true, latencyMs };

  const text = pageText(body);
  const wanted = containsText ? textPattern(containsText) : null;
  if (containsText && !(wanted ? wanted.test(text) : text.includes(pageText(containsText)))) {
    return { success: false, latencyMs, errorMessage: "Missing expected text" };
  }
  if (containsPattern && !new RegExp(containsPattern, "iu").test(text)) {
    return { success: false, latencyMs, errorMessage: "Missing expected pattern" };
  }

  return { success: true, latencyMs };
}
