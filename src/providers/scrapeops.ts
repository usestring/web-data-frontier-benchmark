import axios from "axios";
import type { Provider } from "../types.js";
import { httpErrorMessage, lazy, requireEnv } from "./_shared.js";

const client = lazy(() =>
  axios.create({
    baseURL: "https://proxy.scrapeops.io",
    // ScrapeOps authenticates via the `api_key` query param
    params: { api_key: requireEnv("SCRAPEOPS_API_KEY") }
  })
);

/** ScrapeOps Proxy API Aggregator — routes each request across its provider pool, raw HTML. https://scrapeops.io/docs/proxy-aggregator/ */
export const scrapeops: Provider = {
  name: "scrapeops",
  envKeys: ["SCRAPEOPS_API_KEY"],
  async fetch(url, { timeoutMs, signal }) {
    try {
      const response = await client().request<string>({
        url: "/v1/",
        method: "GET",
        // optimize_request lets the aggregator pick proxy type, rendering and bypass per domain (its auto mode,
        // like ScrapingBee's mode=auto); optimize_for=success_rate prefers the strongest route over the cheapest.
        params: { url, optimize_request: true, optimize_for: "success_rate" },
        responseType: "text",
        signal,
        timeout: timeoutMs
      });

      return { body: typeof response.data === "string" ? response.data : String(response.data ?? ""), statusCode: response.status };
    } catch (e) {
      throw new Error(httpErrorMessage("ScrapeOps", e));
    }
  }
};
