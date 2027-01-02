# Web Data Frontier Benchmark

Compare web access APIs (web unblockers / scrape APIs) head-to-head against a fixed suite of 100
real-world, bot-protected URLs spanning 16 industries (Amazon, Walmart, Zillow, Cloudflare/PerimeterX-guarded
retail and travel sites, etc. — see [Target sites](#target-sites) for the full list). Each provider is sent
the same URLs; a request **passes** when the API returns a `2xx` status **and** the response body contains
the page's expected text.

Read the full write-up: [The Web Scraping Benchmark Problem](https://www.usestring.ai/blog/web-scraping-benchmark-problem).

## Results

Official run: **December 29, 2026** (100 targets × 5 attempts × 19 providers = 9,500 requests;
raw data in [`official_results/benchmark-2026-12-29T23-36-59-172Z.json`](official_results/benchmark-2026-12-29T23-36-59-172Z.json)).

| Rank | Provider    | Success rate | Latency score |  Passed |
| ---: | ----------- | -----------: | ------------: | ------: |
|    1 | string      |        99.6% |         5.04s | 498/500 |
|    2 | olostep     |        95.8% |         9.15s | 479/500 |
|    3 | context_dev |        94.0% |        11.33s | 470/500 |
|    4 | scrapfly    |        91.6% |        15.70s | 458/500 |
|    5 | scrapedo    |        91.2% |         6.86s | 456/500 |
|    6 | apify       |        86.2% |        17.35s | 431/500 |
|    7 | firecrawl   |        81.8% |         8.47s | 409/500 |
|    8 | scraperapi  |        77.6% |        11.99s | 388/500 |
|    9 | scrapingbee |        76.6% |        27.11s | 383/500 |
|   10 | seltz       |        76.4% |        12.13s | 382/500 |
|   11 | bright      |        74.6% |        20.71s | 373/500 |
|   12 | decodo      |        66.6% |        25.19s | 333/500 |
|   13 | zenrows     |        65.2% |        18.41s | 326/500 |
|   14 | zyte        |        58.6% |        17.81s | 293/500 |
|   15 | nimble      |        53.6% |        20.30s | 268/500 |
|   16 | oxylabs     |        45.6% |        16.86s | 228/500 |
|   17 | scrapingdog |        45.0% |        19.74s | 225/500 |
|   18 | browserbase |        33.8% |        14.84s | 169/500 |
|   19 | scrapingant |        31.8% |        15.33s | 159/500 |

Notes on this run:

- 4 of the 100 targets are new since the November run: Traveloka, Fang.com, Baidu and Pokémon Center.
- Olostep and Seltz are new this month. Massive is not included.
- The text check now decodes HTML entities and ignores differences in whitespace and quote style, and the expected
  text changed on several targets. Part of a provider's change since November can come from this.
- Every provider ran with the default settings (concurrency 2, 90-second timeout).
- Two of our request settings held back oxylabs and decodo in this run. The table has not been changed.
  - **oxylabs:** we sent a country name that its API rejects on Amazon, so all 5 Amazon attempts failed. In a
    comparison on December 30, all 100 targets with 5 attempts each, it passed 272 of 500 without that setting and
    243 with it. Its December score is probably several points too low.
  - **decodo:** we named a scraping mode that its API rejects on Amazon, Google and Bing, so all 15 of those attempts
    failed. In a comparison with 1 attempt per target it passed 72 of 100 without that setting and 69 with it.
  - Both adapters are fixed for the next run. The settings were also in place in earlier runs.

Previous official run: November 20, 2026 ([`official_results/benchmark-2026-11-20T17-19-35-469Z.json`](official_results/benchmark-2026-11-20T17-19-35-469Z.json)).
In that run the browserbase and zenrows scores were lower than those services would have earned: Browserbase
answered 188 of its 500 attempts with a payment-required error (402) from our account, and the connection to
ZenRows' API was dropped on 219 of 500 for a reason we have not established. Their changes since November are
not comparable.

## Latency scoring

Latency is an equal-weighted average across target URLs. For a provider that returns verified content,
the target score is the nearest-rank 75th percentile of its successful attempt latencies; failed attempts
do not contribute a fast response time. For a provider with no verified-content response for a target, the
score is the nearest-rank 75th percentile of the successful providers' target scores. If nobody succeeds
on a target, the score is the benchmark's 90-second timeout. Routers' results never set another provider's
latency score (see [Routers](#routers)). Nearest-rank p75 uses
`ceil(0.75 × n)`: one successful value uses that value, two use the slower value, and five use the fourth
value after sorting fastest to slowest.

The CLI's per-provider, per-target output labels the value included in the leaderboard as `Resolved latency`
and identifies whether it came from successful attempts, successful providers, or the timeout.

## How it works

- **Test suite** (`src/tests.const.ts`): each fixture is `{ name, url, antibot?, industry?, containsText? }`. See [Target sites](#target-sites).
- **Providers** (`src/providers/*.ts`): one thin adapter per service that fetches a URL through that
  provider's API and returns `{ body, statusCode }`.
- **Runner** (`src/runner.ts`): runs every test × N attempts per provider with bounded concurrency, then
  aggregates success rate and latency.
- A provider only runs when **all** of its API keys are present in `.env`.

## Quick start

```bash
# 1. Install
npm install            # or: bun install

# 2. Configure keys
cp .env.example .env   # then fill in keys for the providers you want to test

# 3. Run
npm run benchmark      # Node (tsx)
# or
bun run src/cli.ts     # Bun

# Recalculate a report from stored results without sending provider requests
npm run analyze -- --in official_results/benchmark-2026-12-29T23-36-59-172Z.json --out results/recalculated-latency.txt
```

A smoke test against a single provider and a single fixture:

```bash
npm run benchmark -- --providers scrapfly --tests amazon --attempts 1
```

## Benchmark CLI options

| Option                       | Description                                                       |
| ---------------------------- | ----------------------------------------------------------------- |
| `--providers <a,b>`          | Only run these providers (default: all with keys set)             |
| `--tests <a,b>`              | Only run these fixtures by name (default: all)                    |
| `--attempts <n>`             | Attempts per test (default: 5)                                    |
| `--concurrency <n>`          | Parallel requests per provider (default: 2)                       |
| `--provider-concurrency <n>` | Providers to benchmark at once (default: 15)                      |
| `--out <file>`               | Results JSON path (default: `results/benchmark-<timestamp>.json`) |
| `--report-out <file>`        | Rendered report path (default: results path with `.txt`)          |
| `--failures-dir <dir>`       | Keep evidence for every failed attempt (off by default; see below) |
| `--no-health-check`          | Never check whether a failing provider is down (see below) |
| `--delay-ms <n>`             | Wait before each request on each parallel slot (default: 500)     |
| `--start-rate <n>`           | Open this many requests a second until all slots are in use (default: all at once) |
| `--site-gap-ms <n>`          | Minimum time between requests to one site, shared by all providers (default: none) |
| `--seed <n>`                 | Run the providers in the random order this number gives (default: listed order) |
| `--volume-limits <file>`     | Run a [volume pass](#volume-pass) with the plan limits in this file |
| `--capacity-url <url>`       | Slow page for the volume pass's capacity check                    |
| `--capacity-text <text>`     | Text that page contains                                           |
| `-h, --help`                 | Show help                                                         |

Each benchmark run writes the full structured results (every attempt) to JSON and its comparison leaderboard
plus per-provider, per-test breakdown to a companion text report. Use `--report-out` to choose another path.

The results JSON keeps only an error message per failed attempt. To diagnose a miss from the run itself,
pass `--failures-dir <dir>`. For each failed attempt (successes are not written) the runner saves:

- `<dir>/<provider>/<test>-<attempt>.html` (or `.txt`): the body exactly as the checker saw it, capped at 2 MB.
  Absent when the attempt produced no body, such as a timeout or a network error.
- `<dir>/<provider>/<test>-<attempt>.json`: provider, test, URL, attempt, status code, latency, error
  message, the provider's request/trace id when its API returns one (String's `x-trace-id` header), and a
  timestamp.

Recording only observes the adapter's single request; it adds no requests, retries or request parameters.
Failed attempts also carry `traceId` in the results JSON when one was captured.

The results JSON also records how the run was made (`settings`: requests at once, start rate, wait, site gap, provider
order), when each attempt was sent (`startedAt`), and the average number of requests open at once per provider
(`averageInFlight`). A throttled attempt says who throttled it (`throttle`, explained under [Volume pass](#volume-pass)).
In the normal run that is information only: a throttled attempt is a failure like any other.

## Volume pass

The main score is measured at 2 requests at once. A volume pass sends the same pages at a higher number, 25 unless
`--concurrency` says otherwise. It has its own table and is never combined with the main score. No volume results have
been published yet.

```bash
npm run benchmark -- --volume-limits limits.json --capacity-url https://slow.your-site.test/ --capacity-text "some text on it"
```

The rules are the same for every provider, String included:

1. **We only test what our plan allows.** The limits file says how many requests at once the plan we hold with each
   provider allows. A provider whose limit is missing or lower than the number being tested is sent nothing and is
   listed as "Not tested", with our limit. That describes the plan we hold, not the provider.
2. **Capacity is checked first.** Each provider fetches a slow page we host with all the requests open at once. If any
   request fails, or most of them seem to wait in a queue, the provider is listed as "Not tested".
3. **Going over our plan's limit voids the pass.** If that happens during the pass, the provider gets no rate and no
   rank. We fix the plan and run that provider again in full.
4. **Other throttling counts.** If the provider limits us while we are within our plan, or the site itself answers 429,
   the attempt is a failure.
5. **If we cannot tell, we do not score.** Some APIs answer 429 without saying whose limit it was. One such answer leaves
   the provider without a score.
6. **Load on sites is limited.** One provider runs at a time, in a random order whose seed is saved. Requests open at 5 a
   second until all are in use. Requests to one site are at least 1 second apart across all providers, including
   attempts made again after an outage.
7. **Throttling is not an outage.** Throttled attempts do not count toward the run of failures that starts an outage
   check, and that run must be at least as long as the number of requests open at once. The second part applies to every
   run and changes nothing at 2 at once.

There is no wait between requests in a volume pass, against half a second in the normal run, so its latency is not
comparable with the main table's. The "Avg Open" column shows how many requests were really open on average. It is below
the number tested when pages come back fast or while requests are still being opened.

The limits file is a JSON array. We do not commit ours; the table shows the limit each provider ran on.

```json
[
  { "provider": "some_provider", "limit": 50, "source": "account page", "date": "2027-01-01" },
  { "provider": "another_provider", "limit": "none", "source": "https://another.test/pricing", "date": "2027-01-01" }
]
```

`limit` is the number of requests at once, or `"none"` when the plan sets no limit. Convert a limit per second or per
minute to requests at once before writing it down.

`--capacity-url` must be a page you host that takes longer to answer than it takes to open every request: more than 5
seconds for 25 requests at 5 a second. 15 seconds is a good value. `example.com` is refused.

How each adapter tells who throttled a request:

| Provider | Our plan's limit | The provider's own limit | The site's 429 |
| --- | --- | --- | --- |
| apify | 429 with `rate-limit-exceeded`; any other 429 is unclear | | |
| bright | Error codes `client_10110`, `policy_20223` | Error codes for limits on a site or on its network | "response status was rejected: 429" |
| browserbase, decodo, nimble, seltz | The API's own 429 | | The page status inside the answer |
| context_dev | 429 with `RATE_LIMITED` | | |
| firecrawl | The API's own 429, or `concurrencyLimited` on the answer | | The page status inside the answer |
| oxylabs | 429 with nothing left in `x-ratelimit-*-remaining` | | 429 with some left |
| scrapedo, scrapeops, scraperapi, scrapingbee, scrapingdog | 429 | | Reported as another error, not as a 429 |
| scrapfly | `ERR::THROTTLE::*` and the plan's concurrency and quota codes | | The page status inside the answer |
| scrapingant | 409 on the free plan; a 429 is unclear | | |
| zenrows | 429 with `AUTH006` or `AUTH008` | | |
| zyte | `/limits/over-user-limit` | The other `over-…-limit` types | The page status inside the answer |
| string | `X-String-Refusal` naming our rate or concurrency limit | `X-String-Refusal` naming a limit on the site, or a failing site | The page status inside the answer, or `OriginRateLimitedError` |
| massive, olostep | Not documented, so a 429 is unclear | | |

These come from each provider's documentation. An empty cell means the provider documents no such answer. A request that
a provider holds in a queue without saying so cannot be seen during the pass; the limits file and the capacity check are
what guard against it.

## Results analysis

Recalculate the current scoring from a stored benchmark JSON file without calling providers:

```bash
npm run analyze -- --in official_results/benchmark-2026-12-29T23-36-59-172Z.json --out results/recalculated-latency.txt
```

| Option                   | Description                                                        |
| ------------------------ | ------------------------------------------------------------------ |
| `--in`, `--input <file>` | Benchmark results JSON to analyze                                  |
| `--out <file>`           | Rendered report path (default: `results/analysis-<timestamp>.txt`) |
| `-h, --help`             | Show help                                                          |

## Supported providers

| Provider                           | Required `.env` var(s)                                    |
| ---------------------------------- | --------------------------------------------------------- |
| apify (Web Fetch Actor)            | `APIFY_TOKEN`                                             |
| bitfetcher                         | `BITFETCHER_API_KEY`                                      |
| bright (Bright Data Web Unblocker) | `BRIGHT_API_KEY` + `BRIGHT_ZONE`                          |
| zyte                               | `ZYTE_API_KEY`                                            |
| scrapfly                           | `SCRAPFLY_API_KEY`                                        |
| scrapedo (Scrape.do)               | `SCRAPEDO_API_KEY`                                        |
| scrapeops ([router](#routers))     | `SCRAPEOPS_API_KEY`                                       |
| scraperapi                         | `SCRAPERAPI_API_KEY`                                      |
| scrapingant                        | `SCRAPINGANT_API_KEY`                                     |
| scrapingbee                        | `SCRAPINGBEE_API_KEY`                                     |
| scrapingdog                        | `SCRAPINGDOG_API_KEY`                                     |
| zenrows                            | `ZENROWS_API_KEY`                                         |
| oxylabs                            | `OXYLABS_WEB_UNBLOCKER_CREDENTIALS` (`username:password`) |
| firecrawl                          | `FIRECRAWL_API_KEY`                                       |
| massive                            | `MASSIVE_API_KEY`                                         |
| decodo                             | `DECODO_API_KEY`                                          |
| nimble                             | `NIMBLE_API_KEY`                                          |
| context_dev                        | `CONTEXT_DEV_API_KEY`                                     |
| browserbase                        | `BROWSERBASE_API_KEY`                                     |
| olostep                            | `OLOSTEP_API_KEY`                                          |
| seltz                              | `SELTZ_API_KEY`                                           |
| string                             | `STRING_API_KEY`                                          |

### Routers

A router sells access to other companies' scraping APIs through one key and picks one of them for each request.
ScrapeOps is the only router here. Routers run on the same targets, attempts and settings as every other
provider, but the report lists them in their own section, unranked, because they can send requests to providers
that are already in the table. A target a router fails takes its latency from the direct providers.

## Programmatic use

```ts
import {
  PROVIDERS,
  makeExecutor,
  runWebAccessBenchmarkSuite,
  WEB_ACCESS_ALL_TESTS,
  WEB_ACCESS_BENCHMARK_CONFIG,
} from "web-data-frontier-benchmark";

const scrapfly = PROVIDERS.find((p) => p.name === "scrapfly")!;
const result = await runWebAccessBenchmarkSuite(WEB_ACCESS_ALL_TESTS, makeExecutor(scrapfly), WEB_ACCESS_BENCHMARK_CONFIG, "scrapfly");
console.log(result.overallSuccessRate);
```

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Maintainers approve provider
configuration changes from external contributors only after verifying current affiliation with the
affected provider's company, unless a repository maintainer explicitly takes responsibility for
the change. Every adapter must use [one configuration across all sources](CONTRIBUTING.md#what-an-adapter-may-do).
New providers must [supply an API key and funded-account setup instructions](CONTRIBUTING.md#api-key-and-funded-account-required-for-new-providers),
with enough provider-funded credits or quota to cover independent validation and official benchmark
runs before their addition can be accepted.

## Adding a provider

1. Create `src/providers/<name>.ts` exporting a `Provider` (`name`, `envKeys`, `fetch`).
2. Register it in the `PROVIDERS` array in `src/providers/index.ts`.
3. Document its key's environment-variable name in `.env.example` and the table above; never commit the key.
4. Pass `requestError` a throttle signal taken from the provider's documentation, so a [volume pass](#volume-pass) can
   tell our plan's limit from other throttling. Without one, a 429 is recorded as unclear.
5. Confirm the adapter uses one configuration for every source. Supply the required API key and
   include a pathway to create a funded account in your email outreach to maintainers, following
   [CONTRIBUTING.md](CONTRIBUTING.md).

## Notes

- Apify sends every target to the [Web Fetch](https://apify.com/apify/web-fetch) Actor's Standby endpoint
  with `formats: ["raw"]` and `unwrap: true`, so the body is the original HTML and the status code is the
  target's own. The Actor exposes no stealth setting: all fetches go through Apify Proxy's Unblocker group,
  which escalates to browser rendering on its own when a site needs it.
- Each attempt is a single request to the provider's fetch API: no client-side retries and no browser
  sessions driven over CDP. The one exception is an outage, described below. See [CONTRIBUTING.md](CONTRIBUTING.md#what-an-adapter-may-do).
- Attempts run in rounds: one at every target, then the next round. Runs before December 2026 made all attempts
  at one target back to back.
- Before a run, the CLI fetches `https://example.com/` through every provider and refuses to start if one fails.
- After 15 failures in a row across at least 3 targets, or 5 at the end of a run, the runner lets running
  requests finish and fetches that page again through the provider. If it works, the failures stand. If it fails
  twice, the provider is down for us, so the runner waits (1, 2, 4, then 8 minutes) and tries it again. Once it
  works, every failure since the streak began is made again and only the new attempt counts. The replaced failures
  are kept in the results file (`discardedAttempts`) and counted in the report. The same rule applies to every
  provider.
- A provider that stays down, or goes down more than 5 times, is left out of the results, its attempts are saved to
  `<out>.stopped.json`, and the CLI exits 1. After fixing it, rerun it alone and combine the files with
  `npm run merge -- <results.json> <rerun.json> --out <merged.json>`, which rescores every provider together. Files made
  with different settings are refused. Files from before January 2027 do not record their settings, so they only combine
  with each other.
- All requests carry a per-attempt timeout (default 90s). The runner enforces it with an `AbortController`;
  adapters built on an SDK that takes no signal pass the same value as a client-side socket deadline instead.
- Each provider is sent the strongest anti-bot configuration its public API offers: the best proxy pool
  the vendor sells, plus any explicit stealth or bypass switch. JS rendering is a separate axis and is not
  part of the bypass, so it stays off wherever the vendor allows both and every provider is compared on the
  same artifact. ScrapingBee uses Auto Mode with `max_cost: 75`, letting the vendor choose the proxy pool
  and rendering;
  ZenRows and Decodo render because their adapters predate this note.
- Rendering is mostly not the bypass. Among the six caller-selected providers — the ones whose adapter
  sets the flag, so we know what was requested — 32 of the 100 targets were passed by an unrendered
  provider alone, against none passed by a rendering provider alone. Requiring a majority of attempts makes
  it 37 against 0; requiring all five, 45 against 2. So rendering earns its place on a couple of targets
  and costs on most. Bot protection keys on IP reputation and TLS fingerprint before it looks at content,
  so a headless browser mostly buys cost, latency and one more thing to fingerprint — and latency is a
  scored column here. A more expensive tier is not automatically a stronger one. Providers that choose
  rendering server-side are excluded from this comparison; they cannot be sorted into either column
  without guessing.
- In the recorded run, providers fell into two groups, and the distinction matters when reading the numbers:
  - **Caller-selected tier.** ScraperAPI, ScrapingAnt, Scrapingdog, ZenRows, Decodo and Scrapfly expose
    the proxy pool as a request parameter. Each adapter pinned the top pool, so every attempt started
    there rather than escalating into it after a block.
  - **Server-side escalation.** ScrapingBee (Auto Mode), Apify, Zyte, Nimble, Firecrawl, Bright Data,
    Oxylabs, Context.dev, Browserbase and String decide the bypass strategy themselves. The adapter asks
    for the strongest mode it can name and the vendor picks the rest, so the configuration is not fully
    observable from this repo.
  Because String is in the second group, its result reflects our own server-side routing and is not
  parameter-comparable with a pinned-tier provider. Read it as the service's default behaviour.
- See the per-file comments for the exact request shape and the credit cost it implies.
- Running the full suite across many providers makes real, billable API calls. Start with `--attempts 1`
  and a small `--tests` subset.
- Yeah much vibecoding (so catch the AI-isms) but we did read all of the code + verify :)

## Target sites

The suite is 100 domains, one target URL each, defined in [`src/tests.const.ts`](src/tests.const.ts).
Every provider is sent this same list, in the order below. **Site** is the fixture name `--tests`
accepts. **Industry** is the fixture's `industry` field, an editorial grouping of the suite by the kind
of data behind the URL; every target carries exactly one. **Anti-bot** is the fixture's `antibot` field;
`Not classified` means the fixture carries no `antibot` value, not that the site is unprotected.

Vendor spread: Akamai Bot Manager 23, DataDome 19, Cloudflare 15, AWS WAF 11, In-house / custom 11,
PerimeterX / HUMAN 6, Kasada 4, Imperva Incapsula 2, F5 / Shape 1, Fastly Bot Management 1, Knownsec
Jiasule 1, Temu (in-house) 1, Ticketmaster (in-house) 1, Not classified 4.

Industry spread: Retail & ecommerce 20, Fashion & luxury 12, Reviews & local 9, Travel 9, News & finance 8,
Marketplaces & classifieds 7, Social media 7, Real estate 7, Jobs & hiring 5, Tickets & events 4, Grocery &
food 3, Gaming & betting 3, Search engines 3, Developer & research 1, Government 1, Health &
pharmacy 1.

From the December 2026 run, new targets are chosen for buyer relevance and difficulty. Each candidate
list is fixed before its trial. A candidate qualifies when String and the three next-ranked providers
together pass at most 12 of 20 attempts and at least one of them passes 3 of 5.

December had two fixed lists of candidate sites. Three targets were added from the first; each replaced
a target that all four providers had passed 5 of 5 in the previous run, least buyer-relevant first. The
second list, 19 sites picked to widen protection coverage, added one, Pokémon Center, after a retest. Of
the rest, 17 passed more than 12 of 20 attempts and one was held.

Pokémon Center was first held because of a mistake in our check. The expected text was a filter label
containing "&". Without rendering, the page carries that label only inside script data, with the "&"
written as an escape code our checker does not decode, so five correct pages from Scrape.do and one from
Scrapfly were marked as failures. We chose a product name that is in the unrendered page, fixed it
before sending anything, and ran all four providers again, 5 attempts each: Context.dev 5, Scrape.do 4,
Scrapfly 1, String 0, so 10 of 20. The retest made Scrapfly fetch the page fresh on every attempt. The
first check gave 5 of 20, all from Context.dev. Only this site was retested, and only the retest counts.

Starting with the second list, a removal must be a target that String passed 5 of 5 and that passed at
least 75% of attempts across every provider in the previous run, highest pass rate first. Protections
with more than 20 targets go first, and no industry may be left empty. AT&T was removed under this rule
to make room for Pokémon Center; it had passed 70 of 85.

The coverage goals are at least 3 targets each for Akamai, DataDome, Cloudflare, AWS WAF, PerimeterX,
Kasada and Imperva, 2 for F5, at most 20 for any one protection, and at least 6 targets that stack two
protections. A goal is left unmet rather than filled with an easy site. Imperva (2 of 3), F5, the limit
of 20 (Akamai) and stacked protections are unmet today.

A candidate is held when its page cannot be tested fairly. For December, Weibo and Albertsons were held
because the result could depend on whether an adapter turns rendering on, and Tesco because its URL was
being moved.

For January 2027, one fixed list of 25 candidates was tried with String, Olostep, Context.dev and Scrapfly, 5
attempts each. Two qualified, both at 11 of 20: Business Wire (String 5, Scrapfly 4, Olostep 2, Context.dev 0) and
Coupang (String 5, Scrapfly 5, Context.dev 1, Olostep 0). They replace Kroger and eBay under the removal rule
above. Coupang was in the suite until November, when we removed it because String's own result on it was
unstable. Today's removal rule would not allow that, so it was tried again. Of the other 23, 21 passed 14 or more
of 20 and two did not go in:

- **Weibo** passed 5 of 20, all from Context.dev. It is held because Scrapfly passes when its adapter turns
  rendering on and fails when it is off. String failed it 0 of 5.
- **Tesco** passed 5 of 20 (Olostep 2, Scrapfly 2, Context.dev 1, String 0). No provider reached 3 of 5, and its
  URL had moved, so the result counts for nobody. It will be tried again with a new URL.

Smyths Toys and Reddit search were left off the list because we could not open the page to choose its expected
text. We read some candidate pages with our own browser to choose that text, before the list was fixed. Whether
a page loaded for us did not decide which other sites were listed.

Business Wire's expected text was changed after the trial, because Seltz returns the correct page without the first
text. Recounting the saved trial pages with the new text gives the same results.

A second January list, beyond our usual limit of 25 candidates a month, tried harder pages on sites already in the
suite: filtered searches, review pages, financial tables and category listings. Of 25 pages drafted, 8 were held
before any provider was tried, because we could not open the page or could not choose a fair expected text. The
same four providers tried the other 17, 5 attempts each, and passed 336 of 340. Every page passed at least 18 of
20, so none went in and the current pages stay.

This is the set for the January 2027 run. The December 29, 2026 run used the same set with Kroger and eBay in
place of Business Wire and Coupang. Each run's own set is in its results file.

| # | Site | Domain | Target URL | Industry | Anti-bot |
| ---: | --- | --- | --- | --- | --- |
| 1 | allegro | allegro.pl | [link](https://allegro.pl/oferta/bukiet-roz-roze-sztuczne-kwiaty-jak-zywe-prezent-walentynki-piekne-mydlane-16842279548) | Marketplaces & classifieds | DataDome |
| 2 | Amazon | www.amazon.com | [link](https://www.amazon.com/Combination-Lock-Shackle-Security-Mounting-Bicycle-Secure/dp/B08KCWFMRS) | Retail & ecommerce | AWS WAF |
| 3 | nvidia | www.nvidia.com | [link](https://www.nvidia.com/en-us/shop/) | Retail & ecommerce | Akamai Bot Manager |
| 4 | adidas | www.adidas.com | [link](https://www.adidas.com/us/men-shoes) | Fashion & luxury | Akamai Bot Manager |
| 5 | lowes | www.lowes.com | [link](https://www.lowes.com/pd/James-Martin-Vanities-Bristol-72-in-Whitewashed-Walnut-Undermount-Double-Sink-Bathroom-Vanity-with-Eternal-Jasmine-Pearl-Quartz-Top/5013813827) | Retail & ecommerce | Akamai Bot Manager |
| 6 | heb | www.heb.com | [link](https://www.heb.com/category/shop/dairy-eggs/2863/490016) | Grocery & food | Imperva Incapsula |
| 7 | walmart | www.walmart.com | [link](https://www.walmart.com/ip/Nike-Men-s-Short-Sleeve-Just-Do-It-Swoosh-Graphic-Active-T-Shirt-Navy-L/2501897203) | Retail & ecommerce | PerimeterX / HUMAN |
| 8 | wayfair | www.wayfair.com | [link](https://www.wayfair.com/furniture/sb0/sofas-c413892.html) | Retail & ecommerce | PerimeterX / HUMAN |
| 9 | saksfifthavenue | www.saksfifthavenue.com | [link](https://www.saksfifthavenue.com/product/polo-ralph-lauren-classic-cotton-poplin-sport-shirt-0400027276913.html) | Fashion & luxury | DataDome |
| 10 | neimanmarcus | www.neimanmarcus.com | [link](https://www.neimanmarcus.com/p/gorski-reversible-toscana-lamb-shearling-jacket-prod282500173) | Fashion & luxury | DataDome |
| 11 | g2 | www.g2.com | [link](https://www.g2.com/categories/emerging-ai-software?order=g2_score&page=92&_pjax=%23ajax-container#product-list) | Reviews & local | DataDome |
| 12 | aa | www.aa.com | [link](https://www.aa.com/homePage.do) | Travel | Akamai Bot Manager |
| 13 | asda | www.asda.com | [link](https://www.asda.com/groceries/product/frozen-waffles-shapes-wedges/mccain-potato-smiles-454g/478142) | Grocery & food | Cloudflare |
| 14 | lululemon | shop.lululemon.com | [link](https://shop.lululemon.com/p/mens-jackets-and-hoodies-hoodies/Ease-The-Day-Hoodie/_/prod20009295) | Fashion & luxury | Akamai Bot Manager |
| 15 | hilton | www.hilton.com | [link](https://www.hilton.com/en/hotels/nycnhhh-new-york-hilton-midtown/) | Travel | Akamai Bot Manager |
| 16 | nordstrom | www.nordstrom.com | [link](https://www.nordstrom.com/browse/women/clothing/dresses) | Fashion & luxury | F5 / Shape |
| 17 | enel | jobs.enel.com | [link](https://jobs.enel.com/) | Jobs & hiring | Not classified |
| 18 | yelp | www.yelp.com | [link](https://www.yelp.com/search?find_desc=mexican+restuarant&find_loc=Chicago%2C+IL) | Reviews & local | DataDome |
| 19 | zara | www.zara.com | [link](https://www.zara.com/us/en/100-linen-zip-up-overshirt-p04410115.html) | Fashion & luxury | Akamai Bot Manager |
| 20 | louisvuitton | us.louisvuitton.com | [link](https://us.louisvuitton.com/eng-us/products/lv-tilted-sneaker-nvprod7310009v/1AJS39) | Fashion & luxury | Akamai Bot Manager |
| 21 | autozone | www.autozone.com | [link](https://www.autozone.com/p/valvoline-motor-oil-vv179/539362) | Retail & ecommerce | DataDome |
| 22 | homedepot | www.homedepot.com | [link](https://www.homedepot.com/p/Milwaukee-M18-FUEL-18-Volt-Lithium-Ion-Brushless-Cordless-Gen-II-18-Gauge-Brad-Nailer-Tool-Only-2746-20/309752194) | Retail & ecommerce | Akamai Bot Manager |
| 23 | sallybeauty | www.sallybeauty.com | [link](https://www.sallybeauty.com/hair-color/) | Retail & ecommerce | PerimeterX / HUMAN |
| 24 | autotrader | www.autotrader.com | [link](https://www.autotrader.com/cars-for-sale/vehicle/763249459) | Marketplaces & classifieds | Akamai Bot Manager |
| 25 | booking.com | www.booking.com | [link](https://www.booking.com/hotel/us/the-plaza.html) | Travel | AWS WAF |
| 26 | ysl | www.ysl.com | [link](https://www.ysl.com/en-us/shop-women/handbags) | Fashion & luxury | Akamai Bot Manager |
| 27 | zoominfo | www.zoominfo.com | [link](https://www.zoominfo.com/c/microsoft/24904409) | Reviews & local | PerimeterX / HUMAN |
| 28 | emag | www.emag.ro | [link](https://www.emag.ro/telefon-mobil-apple-iphone-17-256gb-5g-black-mg6j4zd-a/pd/DGX9FV3BM/) | Retail & ecommerce | AWS WAF |
| 29 | traveloka | www.traveloka.com | [link](https://www.traveloka.com/en-id/hotel/indonesia/region/bali-102746) | Travel | AWS WAF |
| 30 | indeed | www.indeed.com | [link](https://www.indeed.com/jobs?q=software+engineer&l=New+York) | Jobs & hiring | Cloudflare |
| 31 | marketwatch | www.marketwatch.com | [link](https://www.marketwatch.com/investing/stock/aapl) | News & finance | DataDome |
| 32 | barrons | www.barrons.com | [link](https://www.barrons.com/articles/micron-stock-price-memory-chips-trump-5c6f7870) | News & finance | DataDome |
| 33 | monster | www.monster.com | [link](https://www.monster.com/jobs/search?q=Software+Engineer&where=New+York%2C+NY&page=1&so=m.h.s) | Jobs & hiring | DataDome |
| 34 | mouser | www.mouser.com | [link](https://www.mouser.com/ProductDetail/DFRobot/FIT1030?qs=6avfeC6zeS76UUpWZZX%252B0w%3D%3D) | Retail & ecommerce | Akamai Bot Manager |
| 35 | nytimes | www.nytimes.com | [link](https://www.nytimes.com/live/2026/04/07/world/iran-war-trump-news) | News & finance | DataDome |
| 36 | ralphlauren | www.ralphlauren.com | [link](https://www.ralphlauren.com/men-clothing-button-down-shirts/garment-dyed-oxford-shirt/460022.html) | Fashion & luxury | PerimeterX / HUMAN |
| 37 | realtor | www.realtor.com | [link](https://www.realtor.com/realestateandhomes-search/Chicago_IL) | Real estate | Kasada |
| 38 | tripadvisor | www.tripadvisor.com | [link](https://www.tripadvisor.com/Hotels-g35805-Chicago_Illinois-Hotels.html) | Travel | DataDome |
| 39 | wsj | www.wsj.com | [link](https://www.wsj.com/livecoverage/iran-war-2026-trump-deadline-latest-news) | News & finance | DataDome |
| 40 | epicgames | store.epicgames.com | [link](https://store.epicgames.com/en-US/) | Gaming & betting | Cloudflare |
| 41 | reuters | www.reuters.com | [link](https://www.reuters.com/) | News & finance | DataDome |
| 42 | costco | www.costco.com | [link](https://www.costco.com/laptops.html) | Retail & ecommerce | Kasada |
| 43 | rvtrader | www.rvtrader.com | [link](https://www.rvtrader.com/) | Marketplaces & classifieds | AWS WAF |
| 44 | Coupang | www.coupang.com | [link](https://www.coupang.com/np/search?q=coffee) | Retail & ecommerce | Akamai Bot Manager |
| 45 | chewy | www.chewy.com | [link](https://www.chewy.com/b/dry-food-294) | Retail & ecommerce | Kasada |
| 46 | steam | steamcommunity.com | [link](https://steamcommunity.com/market/) | Gaming & betting | In-house / custom |
| 47 | stockx | stockx.com | [link](https://stockx.com/air-jordan-5-retro-black-university-blue-2026) | Marketplaces & classifieds | Cloudflare |
| 48 | cargurus | www.cargurus.com | [link](https://www.cargurus.com/details/440130010) | Marketplaces & classifieds | DataDome |
| 49 | cars.com | www.cars.com | [link](https://www.cars.com/vehicledetail/31cd78d0-912d-4453-8a36-11d2714eb76e/) | Marketplaces & classifieds | Cloudflare |
| 50 | crunchbase | www.crunchbase.com | [link](https://www.crunchbase.com/organization/string-ai-5443) | Reviews & local | Cloudflare |
| 51 | tesla | www.tesla.com | [link](https://www.tesla.com/modely) | Retail & ecommerce | Akamai Bot Manager |
| 52 | pokemoncenter | www.pokemoncenter.com | [link](https://www.pokemoncenter.com/category/plush) | Retail & ecommerce | Imperva Incapsula |
| 53 | walgreens | www.walgreens.com | [link](https://www.walgreens.com/search/results.jsp?term=ibuprofen) | Health & pharmacy | Akamai Bot Manager |
| 54 | LinkedIn | www.linkedin.com | [link](https://www.linkedin.com/company/microsoft/) | Social media | In-house / custom |
| 55 | hoka | www.hoka.com | [link](https://www.hoka.com/en/us/mens-road/) | Fashion & luxury | DataDome |
| 56 | Instagram | www.instagram.com | [link](https://www.instagram.com/nasa/) | Social media | In-house / custom |
| 57 | Ticketmaster | www.ticketmaster.com | [link](https://www.ticketmaster.com/taylor-swift-tickets/artist/1094215) | Tickets & events | Ticketmaster (in-house) |
| 58 | Capterra | www.capterra.com | [link](https://www.capterra.com/project-management-software/) | Reviews & local | Cloudflare |
| 59 | Reddit | www.reddit.com | [link](https://www.reddit.com/r/webscraping/) | Social media | In-house / custom |
| 60 | Google Search | www.google.com | [link](https://www.google.com/search?q=openai) | Search engines | In-house / custom |
| 61 | YouTube | www.youtube.com | [link](https://www.youtube.com/watch?v=dQw4w9WgXcQ) | Social media | In-house / custom |
| 62 | TikTok | www.tiktok.com | [link](https://www.tiktok.com/@nba) | Social media | In-house / custom |
| 63 | Airbnb | www.airbnb.com | [link](https://www.airbnb.com/s/Paris--France/homes) | Travel | DataDome |
| 64 | Best Buy | www.bestbuy.com | [link](https://www.bestbuy.com/site/apple-airpods-pro-2nd-generation-with-magsafe-case-usb-c-white/6447382.p?skuId=6447382) | Retail & ecommerce | Akamai Bot Manager |
| 65 | Redfin | www.redfin.com | [link](https://www.redfin.com/city/30749/NY/New-York) | Real estate | AWS WAF |
| 66 | Foot Locker | www.footlocker.com | [link](https://www.footlocker.com/category/mens/shoes.html) | Fashion & luxury | Kasada |
| 67 | SeatGeek | seatgeek.com | [link](https://seatgeek.com/taylor-swift-tickets) | Tickets & events | DataDome |
| 68 | Facebook | www.facebook.com | [link](https://www.facebook.com/NASA) | Social media | In-house / custom |
| 69 | farfetch | www.farfetch.com | [link](https://www.farfetch.com/shopping/women/dresses-1/items.aspx) | Fashion & luxury | Akamai Bot Manager |
| 70 | Yahoo Finance | finance.yahoo.com | [link](https://finance.yahoo.com/quote/AAPL/) | News & finance | Not classified |
| 71 | DigiKey | www.digikey.com | [link](https://www.digikey.com/en/products/detail/texas-instruments/NE555P/277057) | Retail & ecommerce | Cloudflare |
| 72 | compass | www.compass.com | [link](https://www.compass.com/homes-for-sale/chicago-il/) | Real estate | AWS WAF |
| 73 | Instacart | www.instacart.com | [link](https://www.instacart.com/store/costco/storefront) | Grocery & food | AWS WAF |
| 74 | Pinterest | www.pinterest.com | [link](https://www.pinterest.com/nasa/) | Social media | In-house / custom |
| 75 | ZipRecruiter | www.ziprecruiter.com | [link](https://www.ziprecruiter.com/Jobs/Software-Engineer) | Jobs & hiring | Cloudflare |
| 76 | imdb | www.imdb.com | [link](https://www.imdb.com/chart/top/) | Reviews & local | AWS WAF |
| 77 | Idealista | www.idealista.com | [link](https://www.idealista.com/venta-viviendas/madrid-madrid/) | Real estate | Cloudflare |
| 78 | Leboncoin | www.leboncoin.fr | [link](https://www.leboncoin.fr/c/voitures) | Marketplaces & classifieds | DataDome |
| 79 | StubHub | www.stubhub.com | [link](https://www.stubhub.com/taylor-swift-tickets) | Tickets & events | DataDome |
| 80 | Skyscanner | www.skyscanner.net | [link](https://www.skyscanner.net/transport/flights/nyca/lond/) | Travel | PerimeterX / HUMAN |
| 81 | Congress.gov | www.congress.gov | [link](https://www.congress.gov/bill/117th-congress/house-bill/3684) | Government | Cloudflare |
| 82 | binance | www.binance.com | [link](https://www.binance.com/en/markets/overview) | News & finance | AWS WAF |
| 83 | seek | www.seek.com.au | [link](https://www.seek.com.au/software-engineer-jobs) | Jobs & hiring | Cloudflare |
| 84 | Apartments.com | www.apartments.com | [link](https://www.apartments.com/new-york-ny/) | Real estate | Akamai Bot Manager |
| 85 | Zoopla | www.zoopla.co.uk | [link](https://www.zoopla.co.uk/for-sale/property/london/) | Real estate | Cloudflare |
| 86 | Trustpilot | www.trustpilot.com | [link](https://www.trustpilot.com/review/amazon.com) | Reviews & local | AWS WAF |
| 87 | Yellow Pages | www.yellowpages.com | [link](https://www.yellowpages.com/chicago-il/restaurants) | Reviews & local | Cloudflare |
| 88 | Kayak | www.kayak.com | [link](https://www.kayak.com/flights/NYC-CHI) | Travel | In-house / custom |
| 89 | opentable | www.opentable.com | [link](https://www.opentable.com/metro/chicago-restaurants) | Reviews & local | Akamai Bot Manager |
| 90 | temu | www.temu.com | [link](https://www.temu.com/60w-fast-charging-usb-to-type-c-cable-high-speed-data-sync-for-iphone-15-16-for--pro-for-ipad-for-samsung-for-xiaomi-other-devices-g-605554969821574.html) | Retail & ecommerce | Temu (in-house) |
| 91 | marriott | www.marriott.com | [link](https://www.marriott.com/en-us/hotels/nycmm-new-york-marriott-marquis/overview/) | Travel | Akamai Bot Manager |
| 92 | Business Wire | www.businesswire.com | [link](https://www.businesswire.com/newsroom) | News & finance | Akamai Bot Manager |
| 93 | axs | www.axs.com | [link](https://www.axs.com/events) | Tickets & events | Cloudflare |
| 94 | roblox | www.roblox.com | [link](https://www.roblox.com/discover) | Gaming & betting | Fastly Bot Management |
| 95 | dicks | www.dickssportinggoods.com | [link](https://www.dickssportinggoods.com/f/mens-running-shoes) | Retail & ecommerce | Akamai Bot Manager |
| 96 | bing | www.bing.com | [link](https://www.bing.com/search?q=openai) | Search engines | Not classified |
| 97 | github | github.com | [link](https://github.com/facebook/react) | Developer & research | Not classified |
| 98 | fang.com | sh.esf.fang.com | [link](https://sh.esf.fang.com/) | Real estate | Knownsec Jiasule |
| 99 | baidu | www.baidu.com | [link](https://www.baidu.com/s?wd=openai) | Search engines | In-house / custom |
| 100 | buybuybaby | buybuybaby.bedbathandbeyond.com | [link](https://buybuybaby.bedbathandbeyond.com/Baby/Cloud-Muslin-Sage-WHite-5pc-Bedding-Set-Levtex-Baby/43435980/product.html) | Retail & ecommerce | Akamai Bot Manager |

## License

[MIT](LICENSE)
