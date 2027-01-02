import axios from "axios";
import type { Provider } from "../types.js";
import { httpErrorMessage, lazy, requireEnv } from "./_shared.js";

const client = lazy(() =>
  axios.create({
    baseURL: "https://api.bitfetcher.io",
    headers: { Authorization: `Bearer ${requireEnv("BITFETCHER_API_KEY")}` }
  })
);

/** BitFetcher Scraping API — residential proxies + automatic JS rendering, raw HTML. https://docs.bitfetcher.io */
export const bitfetcher: Provider = {
  name: "bitfetcher",
  envKeys: ["BITFETCHER_API_KEY"],
  async fetch(url, { timeoutMs, signal }) {
    try {
      const response = await client().request<string>({
        url: "/v1/",
        method: "GET",
        // premium_proxy=true uses residential proxies; js_render=auto fetches over HTTP first and lets the API decide
        // when a page needs a browser. 11 credits per page without a browser, more with one.
        params: { url, js_render: "auto", premium_proxy: true },
        responseType: "text",
        // A page that stays blocked is answered with 422 and its body: keep it for --failures-dir.
        validateStatus: () => true,
        signal,
        timeout: timeoutMs
      });

      return {
        body: typeof response.data === "string" ? response.data : String(response.data ?? ""),
        statusCode: response.status
      };
    } catch (e) {
      throw new Error(httpErrorMessage("BitFetcher", e));
    }
  }
};
