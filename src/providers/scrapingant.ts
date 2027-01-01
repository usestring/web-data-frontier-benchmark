import axios from "axios";
import type { Provider } from "../types.js";
import { lazy, requestError, requireEnv, type ThrottleSignal } from "./_shared.js";

const client = lazy(() =>
  axios.create({
    baseURL: "https://api.scrapingant.com",
    // ScrapingAnt authenticates via the `x-api-key` header
    headers: { "x-api-key": requireEnv("SCRAPINGANT_API_KEY") }
  })
);

/** ScrapingAnt documents one account limit, a 409 on the free plan, and no 429. */
export const scrapingantThrottle: ThrottleSignal = ({ status }) => (status === 409 ? "account" : undefined);

/** ScrapingAnt — /v2/general returns raw HTML. https://docs.scrapingant.com/api-basics */
export const scrapingant: Provider = {
  name: "scrapingant",
  envKeys: ["SCRAPINGANT_API_KEY"],
  async fetch(url, { timeoutMs, signal }) {
    try {
      const response = await client().request<string>({
        url: "/v2/general",
        method: "GET",
        // Highest stealth: residential proxies; browser=false returns the raw page HTML
        params: { url, browser: false, proxy_type: "residential" },
        signal,
        timeout: timeoutMs
      });

      return { body: typeof response.data === "string" ? response.data : "", statusCode: response.status };
    } catch (e) {
      throw requestError("ScrapingAnt", e, scrapingantThrottle);
    }
  }
};
