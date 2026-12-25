// Mixed difficulty curve (2026-12-24). Spec: docs/specs/2026-12-24-reach-and-mixed-curve.md (Part A),
// plan: docs/plans/2026-12-24-mixed-curve.md. Pure functions only — no fetching.
import { MIXED_MIX } from './difficulty';

export type Band = 'Easy' | 'Medium' | 'Hard';
export const BANDS: readonly Band[] = ['Easy', 'Medium', 'Hard'];
const HARDNESS: Record<Band, number> = { Easy: 0, Medium: 1, Hard: 2 };

export type Targets = Record<Band, number>;

/** How many of each band a Mixed game of n questions (or pairs) aims for. Sums to n. */
export function mixedTargets(n: number): Targets {
  if (n <= 0) return { Easy: 0, Medium: 0, Hard: 0 };
  const H = n >= 3 ? Math.max(1, Math.round(MIXED_MIX.Hard * n)) : 0;
  let E = Math.round(MIXED_MIX.Easy * n);
  let M = n - E - H;
  if (M < 0) { E += M; M = 0; }
  return { Easy: E, Medium: M, Hard: H };
}

/** Where a short band borrows from: easier first, then harder. */
export const FILL_ORDER: Record<Band, Band[]> = {
  Easy: ['Medium', 'Hard'],
  Medium: ['Easy', 'Hard'],
  Hard: ['Medium', 'Easy'],
};

/** The harder of two bands (a question returned under two pills counts as the harder one). */
export function harderBand(a: Band, b: Band): Band {
  return HARDNESS[a] >= HARDNESS[b] ? a : b;
}

/**
 * Take targets[b] from the front of each band's pool, then top up any short band from FILL_ORDER leftovers.
 * Each returned item keeps its OWN band. Pools are consumed in their given order (caller's preference order).
 */
export function takeByTargets<T>(pools: Record<Band, readonly T[]>, targets: Targets): { item: T; band: Band }[] {
  const rest: Record<Band, T[]> = { Easy: [...pools.Easy], Medium: [...pools.Medium], Hard: [...pools.Hard] };
  const out: { item: T; band: Band }[] = [];
  const short: Record<Band, number> = { Easy: 0, Medium: 0, Hard: 0 };
  for (const b of BANDS) {
    const got = rest[b].splice(0, Math.max(0, targets[b]));
    for (const item of got) out.push({ item, band: b });
    short[b] = Math.max(0, targets[b]) - got.length;
  }
  for (const b of ['Hard', 'Medium', 'Easy'] as Band[]) {
    for (const from of FILL_ORDER[b]) {
      if (short[b] <= 0) break;
      const got = rest[from].splice(0, short[b]);
      for (const item of got) out.push({ item, band: from });
      short[b] -= got.length;
    }
  }
  return out;
}

/**
 * Hard slot indexes for a sequence of N with H hards. Best effort, rules in precedence order:
 * never two hard in a row, no hard in the first 3, the last hard in the final third (index >= floor(2N/3)).
 */
export function hardPositions(N: number, H: number, rand: () => number = Math.random): number[] {
  if (H <= 0 || N <= 0) return [];
  H = Math.min(H, N);
  for (const s of [3, 2, 1, 0]) {
    if (s >= N) continue;
    if (H === 1) {
      const lo = Math.min(N - 1, Math.max(s, Math.floor((2 * N) / 3)));
      return [lo + Math.floor(rand() * (N - lo))];
    }
    const capacity = Math.floor((N - 1 - s) / 2) + 1; // positions s, s+2, … ≤ N-1
    if (capacity >= H) {
      const step = (N - 1 - s) / (H - 1);
      return Array.from({ length: H }, (_, i) => s + Math.round(i * step));
    }
  }
  // Infeasible (too many hards): every other slot from 0, then free slots from the end backwards.
  const pos = new Set<number>();
  for (let i = 0; i < N && pos.size < H; i += 2) pos.add(i);
  for (let i = N - 1; i >= 0 && pos.size < H; i--) pos.add(i);
  return [...pos].sort((a, b) => a - b);
}

/** Band label for each slot: hards placed by hardPositions, first two other slots Easy, the rest shuffled. */
export function bandSequence(counts: Targets, rand: () => number = Math.random): Band[] {
  const N = counts.Easy + counts.Medium + counts.Hard;
  const seq: (Band | null)[] = Array(N).fill(null);
  for (const p of hardPositions(N, counts.Hard, rand)) seq[p] = 'Hard';
  let easy = counts.Easy;
  const medium = counts.Medium;
  const free = seq.map((b, i) => (b ? -1 : i)).filter((i) => i >= 0);
  const lead = free.slice(0, 2);
  for (const i of lead) if (easy > 0) { seq[i] = 'Easy'; easy--; }
  const rest: Band[] = [...Array<Band>(easy).fill('Easy'), ...Array<Band>(medium).fill('Medium')];
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [rest[i], rest[j]] = [rest[j]!, rest[i]!];
  }
  for (const i of free) if (seq[i] === null) seq[i] = rest.shift() ?? 'Medium';
  return seq as Band[];
}

/** Count bands in a taken list. */
export function countBands(items: readonly { band: Band }[]): Targets {
  const c: Targets = { Easy: 0, Medium: 0, Hard: 0 };
  for (const it of items) c[it.band]++;
  return c;
}

/**
 * Lay items into a band sequence. For each slot take, from that band's pool (input order kept), the first item
 * whose category differs from the previous one, else the first.
 */
export function orderByBands<T>(
  items: readonly { item: T; band: Band }[],
  seq: readonly Band[],
  catOf: (t: T) => string,
): T[] {
  const pools: Record<Band, T[]> = { Easy: [], Medium: [], Hard: [] };
  for (const it of items) pools[it.band].push(it.item);
  const out: T[] = [];
  let last: string | null = null;
  for (const b of seq) {
    const pool = pools[b];
    if (!pool.length) continue;
    let i = pool.findIndex((t) => catOf(t) !== last);
    if (i === -1) i = 0;
    const [t] = pool.splice(i, 1);
    out.push(t!);
    last = catOf(t!);
  }
  return out;
}

/** Full Mixed arrangement: targets → take → sequence → order. */
export function arrangeMixed<T>(
  pools: Record<Band, readonly T[]>,
  n: number,
  catOf: (t: T) => string,
  rand: () => number = Math.random,
): { item: T; band: Band }[] {
  const taken = takeByTargets(pools, mixedTargets(n));
  const seq = bandSequence(countBands(taken), rand);
  const bandOf = new Map(taken.map((t) => [t.item, t.band] as const));
  return orderByBands(taken, seq, catOf).map((item) => ({ item, band: bandOf.get(item)! }));
}

/**
 * Freshest first (fewest local views), shuffled within a view tier, then round-robin across `keyOf` inside each
 * tier (so several pills share the top of the list without a seen question jumping an unseen one).
 */
export function freshestRoundRobin<T>(
  rows: readonly T[],
  viewsOf: (t: T) => number,
  keyOf: (t: T) => string,
  shuffleFn: <U>(a: readonly U[]) => U[],
): T[] {
  const tiers = new Map<number, T[]>();
  for (const r of rows) {
    const v = viewsOf(r);
    if (!tiers.has(v)) tiers.set(v, []);
    tiers.get(v)!.push(r);
  }
  const out: T[] = [];
  for (const [, tier] of [...tiers.entries()].sort((a, b) => a[0] - b[0])) {
    const byKey = new Map<string, T[]>();
    for (const r of shuffleFn(tier)) {
      const k = keyOf(r);
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k)!.push(r);
    }
    const queues = [...byKey.values()];
    while (queues.some((q) => q.length)) for (const q of queues) { const r = q.shift(); if (r !== undefined) out.push(r); }
  }
  return out;
}
