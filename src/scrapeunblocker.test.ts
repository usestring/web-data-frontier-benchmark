import assert from "node:assert/strict";
import test from "node:test";
import axios, { type InternalAxiosRequestConfig } from "axios";
import { scrapeunblocker } from "./providers/scrapeunblocker.js";

const seen: InternalAxiosRequestConfig[] = [];
let answer: { status: number; headers: Record<string, string>; data: string } = { status: 200, headers: {}, data: "" };

// The provider's client is created on first use and inherits this transport.
axios.defaults.adapter = async (config) => {
  seen.push(config);
  return { ...answer, statusText: "", config };
};
process.env.SCRAPEUNBLOCKER_API_KEY = "test-key";

const fetchOnce = (url: string) =>
  scrapeunblocker.fetch(url, { timeoutMs: 90_000, signal: new AbortController().signal });

test("one POST to /getPageSource with the target and the same US exit for every target", async () => {
  answer = { status: 200, headers: {}, data: "<title>Page</title>" };
  const result = await fetchOnce("https://www.example.com/a?b=1");
  const req = seen.at(-1)!;
  assert.equal(req.method, "post");
  assert.equal(req.url, "/getPageSource");
  assert.equal(req.baseURL, "https://api.scrapeunblocker.com");
  assert.deepEqual(req.params, { url: "https://www.example.com/a?b=1", proxy_country: "US" });
  assert.equal(req.headers["X-ScrapeUnblocker-Key"], "test-key");
  assert.deepEqual(result, { body: "<title>Page</title>", statusCode: 200 });
});

test("the target's own non-2xx answer is the status scored", async () => {
  answer = { status: 200, headers: { "x-origin-status": "404" }, data: "<title>Not found</title>" };
  assert.equal((await fetchOnce("https://www.example.com/gone")).statusCode, 404);
});
