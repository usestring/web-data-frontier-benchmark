/**
 * Providers whose product is access to other companies' scraping APIs through one key, choosing one per request.
 * They run on the same targets and settings as everyone else, but are reported in their own section.
 * Keyed by name so stored results files are split the same way.
 */
const ROUTERS: ReadonlySet<string> = new Set(["scrapeops"]);

export function isRouter(provider: string): boolean {
  return ROUTERS.has(provider);
}
