import axios from "axios";
import { normalizeBody } from "../check.js";
import type { Provider } from "../types.js";
import { headerValue, lazy, requestError, requireEnv, type ThrottleSignal } from "./_shared.js";

const client = lazy(() =>
  axios.create({
    baseURL: "https://api.brightdata.com",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${requireEnv("BRIGHT_API_KEY")}`
    }
  })
);

/**
 * Bright names the reason in an error-code header, on a 200 answer as well as on a 429. client_10110 and policy_20223
 * are our account's limits. The others below are limits Bright sets to protect a site or its own network. A target's 429
 * is reported as a rejected response status.
 */
export const brightThrottle: ThrottleSignal = ({ headers }) => {
  const code = headerValue(headers, "x-brd-err-code") ?? headerValue(headers, "x-brd-error-code") ?? "";
  if (/^(client_10110|policy_20223)$/.test(code)) return "account";
  if (/^(policy_2022[0-2]|peer_30050|sr_rate_limit|rate_limit)$/.test(code)) return "provider";
  const message = headerValue(headers, "x-brd-error") ?? headerValue(headers, "x-luminati-error") ?? "";
  return /response status was rejected: 429/.test(message) ? "target" : undefined;
};

/** Bright Data Web Unblocker — POST /request to the user's zone, raw HTML back. */
export const bright: Provider = {
  name: "bright",
  // Zone is provisioned per Bright account, so it's configured separately from the API key.
  envKeys: ["BRIGHT_API_KEY", "BRIGHT_ZONE"],
  async fetch(url, { timeoutMs, signal }) {
    try {
      const response = await client().post(
        "/request",
        { zone: requireEnv("BRIGHT_ZONE"), format: "raw", url, method: "GET", country: "US" },
        { signal, timeout: timeoutMs }
      );

      const brdError = response.headers["x-brd-error"] || response.headers["x-luminati-error"];
      const brdStatusCode = Number.parseInt(response.headers["x-brd-status-code"]);
      if (brdError) {
        throw Object.assign(new Error(`Bright Data error: ${brdError}`), { response });
      }

      return {
        body: normalizeBody(response.data),
        statusCode: Number.isNaN(brdStatusCode) ? response.status : brdStatusCode
      };
    } catch (e) {
      throw requestError("Bright Unblocker", e, brightThrottle);
    }
  }
};
