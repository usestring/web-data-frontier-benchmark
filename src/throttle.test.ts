import assert from "node:assert/strict";
import test from "node:test";
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from "axios";
import { own429IsPlanLimit, requestError, type ApiAnswer, type ThrottleSignal } from "./providers/_shared.js";
import { apifyThrottle } from "./providers/apify.js";
import { brightThrottle } from "./providers/bright.js";
import { contextDevThrottle } from "./providers/context_dev.js";
import { oxylabsThrottle } from "./providers/oxylabs.js";
import { scrapflyThrottle } from "./providers/scrapfly.js";
import { scrapingantThrottle } from "./providers/scrapingant.js";
import { stringThrottle } from "./providers/string.js";
import { zenrowsThrottle } from "./providers/zenrows.js";
import { zyteThrottle } from "./providers/zyte.js";
import { makeExecutor } from "./runner.js";
import type { ProviderFetchResult, Throttle } from "./types.js";

/** What an adapter would throw for this answer. */
function thrown(signal: ThrottleSignal | undefined, { status, headers, data }: ApiAnswer): Throttle | undefined {
  const config = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;
  const response = { status, statusText: "", headers: new AxiosHeaders(headers as Record<string, string>), data, config };
  return requestError("Fake", new AxiosError("failed", undefined, config, undefined, response), signal).throttle;
}

const cases: [string, ThrottleSignal | undefined, ApiAnswer, Throttle | undefined][] = [
  ["a 429 that only means the plan limit", own429IsPlanLimit, { status: 429 }, "account"],
  ["another error from such an API", own429IsPlanLimit, { status: 500 }, undefined],
  ["a 429 from an API that documents none", undefined, { status: 429 }, "unclear"],
  ["apify rate limit, as JSON text", apifyThrottle, { status: 429, data: '{"error":{"type":"rate-limit-exceeded"}}' }, "account"],
  ["apify 429 without that type", apifyThrottle, { status: 429, data: "<html>slow down</html>" }, "unclear"],
  ["bright account limit", brightThrottle, { status: 429, headers: { "x-brd-err-code": "client_10110" } }, "account"],
  ["bright protecting a site", brightThrottle, { status: 429, headers: { "x-brd-err-code": "policy_20220" } }, "provider"],
  ["bright slowing a failing target", brightThrottle, { status: 429, headers: { "x-brd-error-code": "sr_rate_limit" } }, "provider"],
  ["bright reporting the target's 429", brightThrottle, { status: 502, headers: { "x-brd-error-code": "http_status", "x-brd-error": "response status was rejected: 429 Too Many Requests" } }, "target"],
  ["bright 429 without a code", brightThrottle, { status: 429 }, "unclear"],
  ["context.dev plan limit", contextDevThrottle, { status: 429, data: { error_code: "RATE_LIMITED" } }, "account"],
  ["context.dev page it could not load", contextDevThrottle, { status: 400, data: { error_code: "WEBSITE_ACCESS_ERROR" } }, undefined],
  ["scrapfly concurrency", scrapflyThrottle, { status: 429, headers: { "x-scrapfly-reject-code": "ERR::SCRAPE::TOO_MANY_CONCURRENT_REQUEST" } }, "account"],
  ["scrapfly project throttle", scrapflyThrottle, { status: 429, headers: { "x-scrapfly-reject-code": "ERR::THROTTLE::MAX_REQUEST_RATE_EXCEEDED" } }, "account"],
  ["scrapfly 429 with another code", scrapflyThrottle, { status: 429, headers: { "x-scrapfly-reject-code": "ERR::SESSION::CONCURRENT_ACCESS" } }, "unclear"],
  ["scrapingant free plan", scrapingantThrottle, { status: 409 }, "account"],
  ["scrapingant detected by the target", scrapingantThrottle, { status: 423 }, undefined],
  ["string rate limit", stringThrottle, { status: 429, headers: { "x-string-refusal": "string_rate_limited" } }, "account"],
  ["string concurrency limit", stringThrottle, { status: 429, headers: { "x-string-refusal": "string_concurrency_limited" } }, "account"],
  ["string's own limit on a site", stringThrottle, { status: 429, headers: { "x-string-refusal": "string_site_rate_limited" } }, "provider"],
  ["string refusing a failing site", stringThrottle, { status: 429, headers: { "x-string-refusal": "site_failing" } }, "provider"],
  ["string reporting the target's limit", stringThrottle, { status: 502, data: { errorType: "OriginRateLimitedError" } }, "target"],
  ["string 429 without a reason", stringThrottle, { status: 429 }, "unclear"],
  ["zenrows concurrency", zenrowsThrottle, { status: 429, data: '{"code":"AUTH006"}' }, "account"],
  ["zenrows other 429", zenrowsThrottle, { status: 429, data: '{"code":"RESP001"}' }, "unclear"],
  ["zyte key limit", zyteThrottle, { status: 429, data: { type: "/limits/over-user-limit" } }, "account"],
  ["zyte site limit", zyteThrottle, { status: 429, data: { type: "/limits/over-domain-limit" } }, "provider"],
  ["zyte site limit for one account", zyteThrottle, { status: 429, data: { type: "/limits/over-org-domain-limit" } }, "provider"],
  ["zyte overloaded", zyteThrottle, { status: 503, data: { type: "/limits/over-global-limit" } }, "provider"],
  ["zyte ban", zyteThrottle, { status: 520, data: { type: "/download/temporary-error" } }, undefined]
];
for (const [name, signal, answer, expected] of cases) {
  test(`${name}: ${expected ?? "not throttled"}`, () => assert.equal(thrown(signal, answer), expected));
}

test("oxylabs tells its own 429 from the target's by what is left of the plan's rate", () => {
  const answer = (headers: Record<string, string>): ApiAnswer => ({ status: 429, headers: new AxiosHeaders(headers) });
  assert.equal(oxylabsThrottle(answer({ "x-ratelimit-plan-limit": "50", "x-ratelimit-plan-remaining": "0" })), "account");
  assert.equal(oxylabsThrottle(answer({ "x-ratelimit-plan-limit": "50", "x-ratelimit-plan-remaining": "49" })), "target");
  assert.equal(oxylabsThrottle(answer({})), "unclear");
  assert.equal(oxylabsThrottle({ status: 200, headers: { "x-ratelimit-plan-remaining": "0" } }), undefined);
});

test("bright's error inside a 200 answer keeps its message and its reason", () => {
  const response = { status: 200, headers: { "x-brd-err-code": "client_10110" } };
  const error = requestError("Bright Unblocker", Object.assign(new Error("Bright Data error: slow down"), { response }), brightThrottle);
  assert.equal(error.message, "Error making Bright Unblocker request: Bright Data error: slow down");
  assert.equal(error.throttle, "account");
});

test("an error with no answer, or from an SDK that only gives a status, is read safely", () => {
  assert.equal(requestError("Fake", new Error("socket hang up"), own429IsPlanLimit).throttle, undefined);
  assert.equal(requestError("Fake", Object.assign(new Error("429"), { status: 429 }), own429IsPlanLimit).throttle, "account");
});

test("the executor carries the reason, and a 429 page status is the target's", async () => {
  const run = (fetch: () => Promise<ProviderFetchResult>) => makeExecutor({ name: "fake", envKeys: [], fetch })({ name: "t", url: "https://t.test/" }, 1_000);
  const target = await run(async () => ({ body: "", statusCode: 429 }));
  assert.deepEqual([target.success, target.errorMessage, target.throttle], [false, "Status 429", "target"]);
  const own = await run(async () => Promise.reject(Object.assign(new Error("limit"), { throttle: "account" })));
  assert.deepEqual([own.success, own.throttle], [false, "account"]);
  const fine = await run(async () => ({ body: "", statusCode: 200 }));
  assert.equal("throttle" in fine, false);
});
