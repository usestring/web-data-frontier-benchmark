import axios from "axios";
import type { Provider } from "../types.js";
import { bodyFields, lazy, requestError, requireEnv, type ThrottleSignal } from "./_shared.js";

const client = lazy(() =>
  axios.create({
    baseURL: "https://api.zyte.com",
    // Zyte authenticates via HTTP basic auth: API key as username, empty password
    auth: { username: requireEnv("ZYTE_API_KEY"), password: "" },
    headers: { "Content-Type": "application/json" }
  })
);

/**
 * Zyte names the limit in `type`. Only over-user-limit is our plan's. The rest are limits Zyte sets for a site or for
 * its whole service, including the 503 ones.
 */
export const zyteThrottle: ThrottleSignal = ({ data }) => {
  const type = String(bodyFields(data).type ?? "");
  if (type.endsWith("/limits/over-user-limit")) return "account";
  return /\/(limits|extractor)\/over-/.test(type) ? "provider" : undefined;
};

/** Zyte API — POST /v1/extract, base64 httpResponseBody. https://docs.zyte.com/zyte-api/usage/http.html */
export const zyte: Provider = {
  name: "zyte",
  envKeys: ["ZYTE_API_KEY"],
  async fetch(url, { timeoutMs, signal }) {
    try {
      const response = await client().request<{ httpResponseBody?: string; statusCode?: number }>({
        url: "/v1/extract",
        method: "POST",
        data: { url, httpResponseBody: true },
        signal,
        timeout: timeoutMs
      });

      const body = response.data.httpResponseBody
        ? Buffer.from(response.data.httpResponseBody, "base64").toString("utf-8")
        : "";

      return { body, statusCode: response.data.statusCode ?? response.status };
    } catch (e) {
      throw requestError("Zyte", e, zyteThrottle);
    }
  }
};
