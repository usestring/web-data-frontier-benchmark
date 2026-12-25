import axios from "axios";
import type { Provider } from "../types.js";
import { httpErrorMessage, lazy, requireEnv } from "./_shared.js";

const client = lazy(() =>
  axios.create({
    baseURL: "https://api.olostep.com",
    headers: {
      Authorization: `Bearer ${requireEnv("OLOSTEP_API_KEY")}`,
      "Content-Type": "application/json"
    },
    maxRedirects: 0
  })
);

interface OlostepScrapeResponse {
  result?: { html_content?: string | null };
}

export const olostep: Provider = {
  name: "olostep",
  envKeys: ["OLOSTEP_API_KEY"],
  async fetch(url, { timeoutMs, signal }) {
    try {
      const response = await client().post<OlostepScrapeResponse>(
        "/v1/scrapes",
        { url_to_scrape: url, formats: ["html"], remove_css_selectors: "none" },
        { signal, timeout: timeoutMs }
      );

      // Hosted-only results would require a second request, which the benchmark disallows.
      return { body: response.data?.result?.html_content ?? "", statusCode: response.status };
    } catch (e) {
      throw new Error(httpErrorMessage("Olostep", e));
    }
  }
};
