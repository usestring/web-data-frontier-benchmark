import axios from "axios";
import type { Provider } from "../types.js";
import { lazy, own429IsPlanLimit, requestError, requireEnv } from "./_shared.js";

const client = lazy(() =>
  axios.create({
    baseURL: "https://sdk.nimbleway.com",
    headers: {
      Authorization: `Bearer ${requireEnv("NIMBLE_API_KEY")}`,
      "Content-Type": "application/json"
    }
  })
);

/** Nimble Web API — POST /v1/extract, residential IP, automatic driver escalation. https://docs.nimbleway.com */
export const nimble: Provider = {
  name: "nimble",
  envKeys: ["NIMBLE_API_KEY"],
  async fetch(url, { timeoutMs, signal }) {
    try {
      const response = await client().request<{ data?: { html?: string }; status_code?: number }>({
        url: "/v1/extract",
        method: "POST",
        // render:"auto" hands the request to Nimble's optimization engine, which escalates through
        // rendering and stealth driver configurations until the target domain succeeds
        data: { url, render: "auto" },
        signal,
        timeout: timeoutMs
      });

      return { body: response.data.data?.html ?? "", statusCode: response.data.status_code ?? response.status };
    } catch (e) {
      // Nimble documents its own 429 as the plan's rate limit; the target's status is in `status_code`.
      throw requestError("Nimble", e, own429IsPlanLimit);
    }
  }
};
