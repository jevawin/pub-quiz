// Head-to-head (pass and play), 2026-12-20. Spec: docs/specs/2026-12-20-head-to-head.md
import { shuffle } from './shuffle';
import { uiToScoreRange, type UiDifficulty } from './difficulty';
import { getSeenIds, getViewCounts } from './seen-store';
import { fetchForRange, toLoadedQuestion, withCategoryTrails, type RpcRow } from './questions';
import type { LoadedQuestion } from '@/state/quiz';
import { harderBand, mixedTargets, takeByTargets, bandSequence, countBands, orderByBands, type Band } from './mixed';

/** One round: [Team A's question, Team B's question]. */
export type Pair = [LoadedQuestion, LoadedQuestion];
export type H2HSet = { rounds: Pair[]; reserves: Pair[] };

/** Sudden-death pairs fetched beyond the main rounds. */
export const RESERVE_PAIRS = 3;

/** The bucket a question is paired within: difficulty band + category. */
export function pairKey(q: LoadedQuestion, band: string): string {
  const cat = q.scope_slug && q.scope_slug !== 'general' ? q.scope_slug : (q.display_root_slug ?? q.category_slug);
  return `${band}|${cat}`;
}

function catOf(p: Pair): string {
  return p[0].scope_slug && p[0].scope_slug !== 'general' ? p[0].scope_slug : (p[0].display_root_slug ?? p[0].category_slug);
}

/**
 * Pair questions from the same (band, category) bucket, one per team. Input order is preference
 * order (freshest first). Buckets are visited round-robin so the mix spreads across categories,
 * then rounds are ordered so the same category doesn't come up twice in a row where avoidable.
 */
export function buildPairs(
  items: { q: LoadedQuestion; band: string }[],
  perTeam: number,
  reserves: number,
  rand: () => number = Math.random,
  mixed = false,
): H2HSet {
  const buckets = new Map<string, { band: string; qs: LoadedQuestion[] }>();
  for (const { q, band } of items) {
    const k = pairKey(q, band);
    if (!buckets.has(k)) buckets.set(k, { band, qs: [] });
    buckets.get(k)!.qs.push(q);
  }
  const queues: { band: string; pairs: Pair[] }[] = [];
  for (const { band, qs } of buckets.values()) {
    const pairs: Pair[] = [];
    for (let i = 0; i + 1 < qs.length; i += 2) {
      pairs.push(rand() < 0.5 ? [qs[i]!, qs[i + 1]!] : [qs[i + 1]!, qs[i]!]);
    }
    if (pairs.length) queues.push({ band, pairs });
  }
  // Shuffle bucket order (Fisher–Yates with the injected rand, so tests are deterministic).
  for (let i = queues.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [queues[i], queues[j]] = [queues[j]!, queues[i]!];
  }
  if (mixed) return buildMixedPairs(queues, perTeam, reserves, rand);
  const want = perTeam + reserves;
  const picked = roundRobin(queues.map((q) => q.pairs), want);
  const main = interleavePairs(picked.slice(0, perTeam));
  return { rounds: main, reserves: picked.slice(perTeam) };
}

/** Take up to `want` pairs, one per queue in turn (spreads categories). Consumes the queues. */
function roundRobin(queues: Pair[][], want: number): Pair[] {
  const picked: Pair[] = [];
  let progress = true;
  while (picked.length < want && progress) {
    progress = false;
    for (const q of queues) {
      if (picked.length >= want) break;
      const p = q.shift();
      if (p) { picked.push(p); progress = true; }
    }
  }
  return picked;
}

/** Mixed head-to-head (2026-12-24): 50/35/15 over PAIRS, curve-ordered; reserves prefer Medium. */
function buildMixedPairs(
  queues: { band: string; pairs: Pair[] }[],
  perTeam: number,
  reserves: number,
  rand: () => number,
): H2HSet {
  // Round-robin within each band so its pairs spread across categories; the result is that band's preference order.
  const pools: Record<Band, Pair[]> = { Easy: [], Medium: [], Hard: [] };
  for (const b of ['Easy', 'Medium', 'Hard'] as Band[]) {
    const qs = queues.filter((q) => q.band === b).map((q) => q.pairs);
    pools[b] = roundRobin(qs, Number.MAX_SAFE_INTEGER);
  }
  const taken = takeByTargets(pools, mixedTargets(perTeam));
  const used = new Set(taken.map((t) => t.item));
  const left = (b: Band) => pools[b].filter((p) => !used.has(p));
  const reservePairs = [...left('Medium'), ...left('Easy'), ...left('Hard')].slice(0, reserves);
  const rounds = orderByBands(taken, bandSequence(countBands(taken), rand), catOf);
  return { rounds, reserves: reservePairs };
}

/** Greedy: next pair whose category differs from the previous one. */
export function interleavePairs(pairs: Pair[]): Pair[] {
  const out: Pair[] = [];
  const rest = [...pairs];
  let last: string | null = null;
  while (rest.length) {
    let i = rest.findIndex((p) => catOf(p) !== last);
    if (i === -1) i = 0;
    const [p] = rest.splice(i, 1);
    out.push(p!);
    last = catOf(p!);
  }
  return out;
}

/** Fetch and pair questions for a head-to-head game of `perTeam` rounds. */
export async function fetchHeadToHeadQuestions(
  uiDifficulty: UiDifficulty,
  categorySlugs: string[],
  perTeam: number,
): Promise<H2HSet> {
  const bands: Exclude<UiDifficulty, 'Mixed'>[] = uiDifficulty === 'Mixed' ? ['Easy', 'Medium', 'Hard'] : [uiDifficulty];
  const allSelected = categorySlugs.length === 0 || categorySlugs.includes('general');
  const slugs = allSelected ? ['general'] : categorySlugs;
  const excludeIds = getSeenIds();
  const need = 2 * (perTeam + RESERVE_PAIRS);
  // Mixed: each band gets the full budget (pairing needs two same-bucket questions; thin bands starve otherwise).
  const perCombo = Math.max(4, Math.ceil((need * 2) / (slugs.length * (uiDifficulty === 'Mixed' ? 1 : bands.length))) + 2);

  const batches = await Promise.all(
    slugs.flatMap((slug) =>
      bands.map((band) => {
        const { min, max } = uiToScoreRange(band);
        return fetchForRange(min, max, slug, perCombo, excludeIds).then((rows) =>
          rows.map((r) => ({ row: { ...r, fetched_for: slug } as RpcRow, band })),
        );
      }),
    ),
  );

  // Dedupe; then freshest first (fewest local views), shuffled within a view-count tier.
  const seen = new Set<string>();
  const all: { row: RpcRow; band: string }[] = [];
  // A question returned in two bands (two pills) counts in the harder band, keeping that pill's scope.
  const byId = new Map<string, { row: RpcRow; band: string }>();
  for (const b of batches) for (const it of b) {
    const prev = byId.get(it.row.id);
    if (!prev || harderBand(prev.band as Band, it.band as Band) !== prev.band) byId.set(it.row.id, it);
  }
  for (const it of byId.values()) if (!seen.has(it.row.id)) { seen.add(it.row.id); all.push(it); }
  const views = getViewCounts(all.map((it) => it.row.id));
  const tiers = new Map<number, typeof all>();
  for (const it of all) {
    const c = views[it.row.id] ?? 0;
    if (!tiers.has(c)) tiers.set(c, []);
    tiers.get(c)!.push(it);
  }
  const ordered = [...tiers.entries()].sort((a, b) => a[0] - b[0]).flatMap(([, v]) => shuffle(v));

  const loaded: { q: LoadedQuestion; band: string }[] = [];
  for (const it of ordered) {
    try { loaded.push({ q: toLoadedQuestion(it.row), band: it.band }); } catch { /* malformed row: skip */ }
  }
  const withTrails = await withCategoryTrails(loaded.map((l) => l.q));
  const items = withTrails.map((q, i) => ({ q, band: loaded[i]!.band }));
  const set = buildPairs(items, perTeam, RESERVE_PAIRS, Math.random, uiDifficulty === 'Mixed');
  if (set.rounds.length === 0) throw new Error('Not enough questions for head-to-head — try a different category or difficulty');
  return set;
}

// --- team names + mode, remembered on this device ---
const NAMES_KEY = 'pq_h2h_names';
const MODE_KEY = 'pq_mode';
export type Mode = 'solo' | 'h2h';
export const DEFAULT_NAMES: [string, string] = ['Team A', 'Team B'];

export function readNames(): [string, string] {
  try {
    const v = JSON.parse(localStorage.getItem(NAMES_KEY) ?? 'null');
    if (Array.isArray(v) && v.length === 2 && v.every((s) => typeof s === 'string')) return [String(v[0]), String(v[1])];
  } catch { /* ignore */ }
  return [...DEFAULT_NAMES];
}
export function writeNames(n: [string, string]): void {
  try { localStorage.setItem(NAMES_KEY, JSON.stringify(n)); } catch { /* ignore */ }
}
/** Blank names fall back to the defaults. */
export function cleanNames(n: [string, string]): [string, string] {
  return [n[0].trim() || DEFAULT_NAMES[0], n[1].trim() || DEFAULT_NAMES[1]];
}
export function readMode(): Mode {
  try { return localStorage.getItem(MODE_KEY) === 'h2h' ? 'h2h' : 'solo'; } catch { return 'solo'; }
}
export function writeMode(m: Mode): void {
  try { localStorage.setItem(MODE_KEY, m); } catch { /* ignore */ }
}
