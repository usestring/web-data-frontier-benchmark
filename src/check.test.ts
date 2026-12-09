import assert from "node:assert/strict";
import test from "node:test";
import { pageText, validateResponse } from "./check.js";

const pass = (body: string, text?: string, pattern?: string) => validateResponse(body, 200, 1, text, pattern).success;

test("a fixture written with an entity matches the same page serialized with the plain character", () => {
  // adidas: the server sends `Men&#x27;s`, a browser-serialized DOM has `Men's`.
  assert.equal(pass("<title>Men's Shoes | adidas US</title>", "Men&#x27;s Shoes | adidas US"), true);
  assert.equal(pass("<title>Men&#x27;s Shoes | adidas US</title>", "Men&#x27;s Shoes | adidas US"), true);
});

test("a fixture written with the plain character matches a page that encodes it", () => {
  // arxiv: the fixture says `>`, the page may carry `&gt;`.
  assert.equal(pass("<div>Computer Science &gt; Computation and Language</div>", "Computer Science > Computation and Language"), true);
});

test("line breaks, non-breaking spaces and typographic quotes do not decide a result", () => {
  assert.equal(pass("<h1>Discover\n   Your&nbsp;Perfect Home</h1>", "Discover Your Perfect Home"), true);
  assert.equal(pass("<p>LOEWE’s long-sleeve top</p>", "LOEWE's long-sleeve top"), true);
});

test("text that is not on the page still fails", () => {
  const result = validateResponse("<title>Access denied</title>", 200, 1, "Men's Shoes");
  assert.equal(result.success, false);
  assert.equal(result.errorMessage, "Missing expected text");
});

test("a pattern matches wording that varies between visits", () => {
  assert.equal(pass("<span id=productTitle>Bike U Lock, 20mm Heavy Duty</span>", undefined, "bike u? ?lock"), true);
  const result = validateResponse("<title>Robot check</title>", 200, 1, undefined, "bike u? ?lock");
  assert.equal(result.success, false);
  assert.equal(result.errorMessage, "Missing expected pattern");
});

test("a non-2xx status fails before any content check", () => {
  assert.equal(validateResponse("<title>Men's Shoes</title>", 404, 1, "Men's Shoes").errorMessage, "Status 404");
});

test("punctuation, symbols and inline tags between the words of a fixture do not decide a result", () => {
  assert.equal(pass("<h1><span>Men's</span> Shoes</h1><p>| adidas US</p>", "Men's Shoes | adidas US"), true);
  assert.equal(pass("<title>Men’s Shoes – adidas US</title>", "Men&#x27;s Shoes | adidas US"), true);
  assert.equal(pass("<title>USB to Type C Cable</title>", "USB to Type-C Cable"), true);
  assert.equal(pass("<div>Computer&nbsp;Science&nbsp;&gt;&nbsp;Computation and Language</div>", "Computer Science > Computation and Language"), true);
  assert.equal(pass("<p>Telefon mobil Apple iPhone 17,&#160;256GB, 5G</p>", "Telefon mobil Apple iPhone 17, 256GB, 5G"), true);
  assert.equal(pass("<h1>BUKIET RÓŻ RÓŻE</h1>", "bukiet róż róże"), true);
});

test("every word of a fixture must still be there, in order", () => {
  assert.equal(pass("<title>Men's Sneakers | adidas US</title>", "Men's Shoes | adidas US"), false);
  assert.equal(pass("<title>adidas US | Men's Shoes</title>", "Men's Shoes | adidas US"), false);
  // a gap is never a word: two words a page splits with another word do not match
  assert.equal(pass("<title>USB C to Type C Cable</title>", "USB Type C Cable"), false);
});

test("a fixture of symbols only still needs its text on the page", () => {
  assert.equal(pass("<p>price: $$$</p>", "$$$"), true);
  assert.equal(pass("<p>price: 12</p>", "$$$"), false);
});

test("the word pattern stays fast on a large page and on unclosed angle brackets", () => {
  const big = "<div>" + "<span class=x>word</span> ".repeat(80_000) + "</div>" + "<".repeat(50_000);
  const t0 = Date.now();
  assert.equal(pass(big, "Computer Science > Computation and Language"), false);
  assert.ok(Date.now() - t0 < 2000);
});

test("words a block page echoes in its URL are not the page's text", () => {
  const login = '<title>Job Seeker Login</title><a href="/authn/login?next_url=%2fjobs%2fsoftware-engineer">Log in</a>';
  assert.equal(pass(login, "Software Engineer"), false);
  const captcha = '<form action="/air-jordan-5-retro-black?__cf_chl_tk=x"><p>Verify you are human</p></form>';
  assert.equal(pass(captcha, "Jordan 5 Retro"), false);
  // ...while joiners next to spaces, and the fixture's own joiners, still match
  assert.equal(pass("<title>Hotels &amp; Resorts - New York</title>", "Hotels & Resorts | New York"), true);
  assert.equal(pass("<p>Valvoline MaxLife 5W-30, 1.5 L, 24/7</p>", "Valvoline MaxLife 5W-30, 1.5 L, 24/7"), true);
});
