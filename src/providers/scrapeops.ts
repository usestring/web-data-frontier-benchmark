import axios from "axios";
import type { Provider } from "../types.js";
import { lazy, own429IsPlanLimit, requestError, requireEnv } from "./_shared.js";

const client = lazy(() =>
  axios.create({
    baseURL: "https://proxy.scrapeops.io",
    // ScrapeOps authenticates via the `api_key` query param
    params: { api_key: requireEnv("SCRAPEOPS_API_KEY") }
  })
);

/** Per-request credit ceiling for optimize_request; see the mapping to ScrapingBee's max_cost below. */
export const SCRAPEOPS_MAX_REQUEST_COST = 80;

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
        // Without max_request_cost the aggregator caps a request at 1,000 credits, and success_rate may pick a
        // pricier route than cost-based optimization would. 80 credits is ScrapeOps' top documented anti-bot tier
        // (generic_level_4), the counterpart of ScrapingBee's max_cost: 75 (its stealth-proxy tier): each entry
        // may use its strongest bypass and nothing above it. The two vendors' credits are not the same price, so
        // this matches tiers, not dollars. https://scrapeops.io/docs/web-scraping-proxy-api-aggregator/account/request-costs/
        // ScrapeOps documents no response cache and no cache parameter, so there is no cache to turn off here,
        // unlike ScraperAPI (cache_control) and Firecrawl (maxAge).
        params: { url, optimize_request: true, optimize_for: "success_rate", max_request_cost: SCRAPEOPS_MAX_REQUEST_COST },
        responseType: "text",
        signal,
        timeout: timeoutMs
      });

      return { body: typeof response.data === "string" ? response.data : String(response.data ?? ""), statusCode: response.status };
    } catch (e) {
      // ScrapeOps documents 429 as its concurrency limit and answers 500 when a target cannot be fetched.
      throw requestError("ScrapeOps", e, own429IsPlanLimit);
    }
  }
};
