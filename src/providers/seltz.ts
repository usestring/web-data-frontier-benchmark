import axios from "axios";
import type { Provider } from "../types.js";
import { lazy, own429IsPlanLimit, requestError, requireEnv } from "./_shared.js";

const client = lazy(() =>
  axios.create({
    baseURL: "https://api.seltz.ai",
    headers: {
      "x-api-key": requireEnv("SELTZ_API_KEY"),
      "Content-Type": "application/json"
    },
    maxRedirects: 0
  })
);

interface SeltzFetchResult {
  requested_url?: string;
  /** "ok" when Seltz reached the page, whatever status the origin returned. "error" when it could not fetch it. */
  status?: "ok" | "error";
  error?: { code?: string; message?: string };
  markdown?: string | null;
  /** The origin's own HTTP status for the main document. */
  http_status_code?: number;
}

/**
 * Seltz Fetch — POST /v1/fetch, one URL per request, markdown format. https://docs.seltz.ai/fetch/reference
 *
 * One configuration for every target: Seltz has a single tier, so there is no proxy, rendering or anti-bot
 * option to choose, and it picks its retrieval strategy server-side. `max_age_seconds: 0` makes it fetch the
 * page live instead of serving a stored copy, like the cache-off settings on the other adapters.
 *
 * Seltz reports `status: "ok"` for any page it reached, including 403 and 500 responses from the origin, and
 * puts the origin's code in `http_status_code`. The adapter returns that code, so the runner scores the
 * origin's status the same way it does for providers that pass the status through.
 */
export const seltz: Provider = {
  name: "seltz",
  envKeys: ["SELTZ_API_KEY"],
  async fetch(url, { timeoutMs, signal }) {
    try {
      const response = await client().post<{ results?: SeltzFetchResult[] }>(
        "/v1/fetch",
        { urls: [url], formats: ["markdown"], max_age_seconds: 0 },
        { signal, timeout: timeoutMs }
      );

      const result = response.data?.results?.[0];
      if (!result) throw new Error("Seltz response had no result for the URL");
      if (result.status !== "ok") {
        throw new Error(`Seltz could not fetch the page (${result.error?.code ?? "unknown error"})`);
      }

      return { body: result.markdown ?? "", statusCode: result.http_status_code ?? response.status };
    } catch (e) {
      // Seltz documents its own 429 as RATE_LIMITED; the target's status is in `http_status_code`.
      throw requestError("Seltz", e, own429IsPlanLimit);
    }
  }
};
