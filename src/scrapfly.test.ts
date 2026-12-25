import assert from "node:assert/strict";
import test from "node:test";
import { scrapflyParams } from "./providers/scrapfly.js";

test("every Scrapfly request asks for a fresh fetch, not a stored copy", () => {
  const params = scrapflyParams("https://example.test/");
  assert.equal(params.cache, true);
  assert.equal(params.cache_clear, true);
});

test("the freshness params leave the rest of the Scrapfly request unchanged", () => {
  const { cache, cache_clear, ...rest } = scrapflyParams("https://example.test/");
  assert.deepEqual(rest, {
    url: "https://example.test/",
    asp: true,
    render_js: false,
    proxy_pool: "public_residential_pool"
  });
});
