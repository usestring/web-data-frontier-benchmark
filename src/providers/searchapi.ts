import axios from "axios";
import type { Provider } from "../types.js";
import { httpErrorMessage, lazy, requireEnv } from "./_shared.js";

const client = lazy(() =>
  axios.create({
    baseURL: "https://www.searchapi.io/api/v1",
    headers: { Authorization: `Bearer ${requireEnv("SEARCHAPI_API_KEY")}` }
  })
);

interface ScrapeResponse {
  scrape_metadata?: { id?: string };
  /** The target's own answer. */
  target?: { status?: number };
  outputs?: { html?: string };
}

/**
 * SearchApi Scrape API — POST /api/v1/scrape, HTML output. https://www.searchapi.io/docs/scrape-api
 *
 * `mode: "auto"` is the API's default: it loads the page without running JavaScript, and decides server-side
 * whether to load it again in a browser. A scrape costs 1 credit, or 5 when the browser answered. A failed one is
 * free. Pages are always fetched live, so there is no cache to turn off.
 *
 * The API answers 200 whenever the target answered, a 404 included, so the adapter returns the target's own status.
 * A blocked or unreachable target is an error status from the API.
 */
export const searchapi: Provider = {
  name: "searchapi",
  envKeys: ["SEARCHAPI_API_KEY"],
  async fetch(url, { timeoutMs, signal }) {
    try {
      const response = await client().post<ScrapeResponse>(
        "/scrape",
        { url, mode: "auto", formats: ["html"] },
        { signal, timeout: timeoutMs }
      );
      const { scrape_metadata, target, outputs } = response.data;

      return { body: outputs?.html ?? "", statusCode: target?.status ?? response.status, traceId: scrape_metadata?.id };
    } catch (e) {
      throw new Error(httpErrorMessage("SearchApi", e));
    }
  }
};
