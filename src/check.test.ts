import assert from "node:assert/strict";
import test from "node:test";
import { validateResponse } from "./check.js";

const pass = (body: string, text: string) => validateResponse(body, 200, 1, text).success;

test("entities match on either side", () => {
  assert.equal(pass("<title>Men's Shoes | adidas US</title>", "Men&#x27;s Shoes | adidas US"), true);
  assert.equal(pass("<div>Computer Science &gt; Computation and Language</div>", "Computer Science > Computation and Language"), true);
});

test("&nbsp;, line breaks and repeated spaces count as one space", () => {
  assert.equal(pass("<div>Computer&nbsp;Science</div>", "Computer Science"), true);
  assert.equal(pass("<h1>Discover\n   Your Perfect Home</h1>", "Discover Your Perfect Home"), true);
});

test("typographic quotes match straight ones", () => {
  assert.equal(pass("<p>LOEWE’s long-sleeve top</p>", "LOEWE's long-sleeve top"), true);
  assert.equal(pass("<p>“Best” seller</p>", '"Best" seller'), true);
});

test("text that is not on the page still fails", () => {
  const r = validateResponse("<title>Access denied</title>", 200, 1, "Men's Shoes");
  assert.equal(r.success, false);
  assert.equal(r.errorMessage, "Missing expected text");
});

test("tags or other words between the fixture's words still fail", () => {
  assert.equal(pass("<h1><span>Men's</span> Shoes</h1>", "Men's Shoes"), false);
  assert.equal(pass("<title>Men's Sneakers Shoes</title>", "Men's Shoes"), false);
});

test("a non-2xx status fails before the text check", () => {
  assert.equal(validateResponse("<title>Men's Shoes</title>", 404, 1, "Men's Shoes").errorMessage, "Status 404");
});
