import axios from "axios";
import type { Provider } from "../types.js";
import { bodyFields, lazy, requestError, requireEnv, type ThrottleSignal } from "./_shared.js";

const client = lazy(() =>
  axios.create({
    baseURL: "https://api.zenrows.com",
    // ZenRows authenticates via the `apikey` query param
    params: { apikey: requireEnv("ZENROWS_API_KEY") }
  })
);

/** ZenRows documents AUTH006 as the plan's concurrency limit and AUTH008 as its rate limit. */
export const zenrowsThrottle: ThrottleSignal = ({ status, data }) =>
  status === 429 && ["AUTH006", "AUTH008"].includes(String(bodyFields(data).code)) ? "account" : undefined;

/** ZenRows Universal Scraper API — residential proxies + JS render. https://docs.zenrows.com */
export const zenrows: Provider = {
  name: "zenrows",
  envKeys: ["ZENROWS_API_KEY"],
  async fetch(url, { timeoutMs, signal }) {
    try {
      const response = await client().request<string>({
        url: "/v1/",
        method: "GET",
        // Highest-stealth combo: residential IPs + JS rendering unlocks most anti-bot pages; default body is raw HTML
        params: { url, premium_proxy: true, js_render: true },
        responseType: "text",
        signal,
        timeout: timeoutMs
      });

      return { body: typeof response.data === "string" ? response.data : String(response.data ?? ""), statusCode: response.status };
    } catch (e) {
      throw requestError("ZenRows", e, zenrowsThrottle);
    }
  }
};
