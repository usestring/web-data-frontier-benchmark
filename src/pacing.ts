export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Keeps requests to one site at least `gapMs` apart, whoever sends them. */
export class SiteGap {
  /** Per host, when its latest request was let through. */
  private readonly turns = new Map<string, Promise<number>>();

  constructor(readonly gapMs: number) {}

  async wait(url: string): Promise<void> {
    const host = new URL(url).hostname;
    const turn = (this.turns.get(host) ?? Promise.resolve(0)).then(async (last) => {
      // A timer can fire slightly early, so check the clock again.
      for (let left = last + this.gapMs - Date.now(); left > 0; left = last + this.gapMs - Date.now()) await sleep(left);
      return Date.now();
    });
    this.turns.set(host, turn);
    await turn;
  }
}

/** Runs `count` jobs, starting one every 1/rate seconds, or all together without a rate. */
export async function startPaced<T>(count: number, rate: number | undefined, job: (index: number) => Promise<T>): Promise<T[]> {
  return Promise.all(
    Array.from({ length: count }, async (_, i) => {
      if (rate && i > 0) await sleep((i * 1000) / rate);
      return job(i);
    })
  );
}

/** The same order for the same seed (Fisher-Yates over mulberry32). */
export function shuffled<T>(items: readonly T[], seed: number): T[] {
  let state = seed >>> 0;
  const random = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
