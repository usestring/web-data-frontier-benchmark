import axios from "axios";
import type { Provider } from "../types.js";
import { headerValue, httpErrorMessage, lazy, requireEnv } from "./_shared.js";

/** Set when the target itself answered with a non-2xx page (dead URL, origin 5xx); its status is what we score. */
const ORIGIN_STATUS_HEADER = "x-origin-status";

const client = lazy(() =>
  axios.create({
    baseURL: "https://api.scrapeunblocker.com",
    headers: { "X-ScrapeUnblocker-Key": requireEnv("SCRAPEUNBLOCKER_API_KEY") }
  })
);

/** ScrapeUnblocker - POST /getPageSource, the page's HTML, US exits for every target. https://docs.scrapeunblocker.com */
export const scrapeunblocker: Provider = {
  name: "scrapeunblocker",
  envKeys: ["SCRAPEUNBLOCKER_API_KEY"],
  async fetch(url, { timeoutMs, signal }) {
    try {
      const response = await client().request<string>({
        url: "/getPageSource",
        method: "POST",
        // The API picks the engine (plain HTTP or a browser) and retries inside its own budget; the
        // adapter only fixes the exit country, the same for every target, as other adapters do.
        params: { url, proxy_country: "US" },
        responseType: "text",
        signal,
        timeout: timeoutMs
      });
      const origin = Number.parseInt(headerValue(response.headers, ORIGIN_STATUS_HEADER) ?? "", 10);
      const body = typeof response.data === "string" ? response.data : String(response.data ?? "");
      return { body, statusCode: Number.isFinite(origin) ? origin : response.status };
    } catch (e) {
      throw new Error(httpErrorMessage("ScrapeUnblocker", e));
    }
  }
};
