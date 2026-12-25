import { supabase } from './supabase';
import { shuffle } from './shuffle';
import { uiToScoreRange, type UiDifficulty } from './difficulty';
import { getViewCounts, getSeenIds } from './seen-store';
import type { LoadedQuestion } from '@/state/quiz';
import { BANDS, harderBand, arrangeMixed, freshestRoundRobin, type Band } from './mixed';

// Phase 999.8 Plan 05: questions are filtered by score-range against the
// question_categories join table, not by a single 'difficulty' enum on questions.
// The web RPC contract changed but this module keeps its public signatures
// stable so Setup/Play screens do not need to change. The `easy/normal/hard`
// keys in CategoryCounts now come from the new banded RPC output (counts_by_root_category
// buckets effective scores into easy = 67..100, normal = 34..66, hard = 0..33).

export type CategoryCounts = Record<string, { easy: number; normal: number; hard: number; total: number }>;

type CountsRow = { root_slug: string; difficulty: 'easy' | 'normal' | 'hard'; question_count: number };

/** Fetch per-root-category question counts, keyed by root slug, per difficulty band. */
export async function fetchCountsByRootCategory(): Promise<CategoryCounts> {
  const { data, error } = await supabase.rpc('counts_by_root_category');
  if (error) throw error;
  const rows = (data ?? []) as CountsRow[];
  const out: CategoryCounts = {};
  for (const r of rows) {
    const bucket = out[r.root_slug] ?? { easy: 0, normal: 0, hard: 0, total: 0 };
    bucket[r.difficulty] = r.question_count;
    out[r.root_slug] = bucket;
  }
  for (const slug of Object.keys(out)) {
    const b = out[slug]!;
    b.total = b.easy + b.normal + b.hard;
  }
  return out;
}

export type RpcRow = {
  id: string;
  question_text: string;
  correct_answer: string;
  distractors: string[];
  explanation: string | null;
  fun_fact: string | null;
  category_id: string;
  category_slug: string;
  fetched_for?: string;
};

/**
 * Greedy interleave by category_slug: walk the input, picking the first
 * remaining row whose slug differs from the previous emitted slug. If none
 * differ, take the first remaining (only happens when the tail shares one
 * slug). O(n^2) — fine for n <= 20. Best-effort: if the user picked a single
 * category, this is a no-op.
 */
export function interleaveByCategory(rows: RpcRow[]): RpcRow[] {
  const out: RpcRow[] = [];
  const remaining = [...rows];
  let lastSlug: string | null = null;
  while (remaining.length > 0) {
    let pickIdx = remaining.findIndex((r) => r.category_slug !== lastSlug);
    if (pickIdx === -1) pickIdx = 0;
    const [picked] = remaining.splice(pickIdx, 1);
    out.push(picked!);
    lastSlug = picked!.category_slug;
  }
  return out;
}

export function toLoadedQuestion(r: RpcRow): LoadedQuestion {
  const distractors = Array.isArray(r.distractors) ? r.distractors : [];
  const options = shuffle([r.correct_answer, ...distractors]);
  if (options.length !== 4) {
    throw new Error(
      `Question ${r.id} has ${options.length} options (expected 4). ` +
      `Correct: "${r.correct_answer}", distractors: ${JSON.stringify(r.distractors)}`
    );
  }
  const correctIndex = options.indexOf(r.correct_answer);
  return {
    id: r.id,
    question_text: r.question_text,
    options,
    correctIndex,
    explanation: r.explanation,
    fun_fact: r.fun_fact ?? null,
    category_slug: r.category_slug ?? 'general',
    // 'general' = every root except General Knowledge (question_breadcrumbs, 00061), so an "All" quiz shows the real category.
    scope_slug: r.fetched_for && r.fetched_for !== 'general' ? r.fetched_for : 'general',
  };
}

/** Fetch rows for one score-range + category slug combo, excluding seen IDs server-side. */
export async function fetchForRange(
  scoreMin: number,
  scoreMax: number,
  categorySlug: string,
  limit: number,
  excludeIds: string[],
): Promise<RpcRow[]> {
  const { data, error } = await supabase.rpc('random_published_questions_excluding', {
    p_score_min: scoreMin,
    p_score_max: scoreMax,
    p_category_slug: categorySlug,
    p_limit: limit,
    p_exclude_ids: excludeIds,
  });
  if (error) throw error;
  return (data ?? []) as RpcRow[];
}

/** Count available questions across the score range + slugs, excluding seen IDs. */
export async function countAvailableQuestions(
  uiDifficulty: UiDifficulty,
  categorySlugs: string[],
  excludeSeen: boolean,
): Promise<number> {
  const { min, max } = uiToScoreRange(uiDifficulty);
  const allSelected = categorySlugs.length === 0 || categorySlugs.includes('general');
  const slugs = allSelected ? ['general'] : categorySlugs;
  const excludeIds = excludeSeen ? getSeenIds() : [];

  const { data, error } = await supabase.rpc('count_available_questions', {
    p_score_min: min,
    p_score_max: max,
    p_category_slugs: slugs,
    p_exclude_ids: excludeIds,
  });
  if (error) throw error;
  return (data as number) ?? 0;
}

/** Dedupe, then prefer questions with fewest views. Within same view-count tier, shuffle. */
function dedupeAndPickFreshest(batches: RpcRow[][], n: number): RpcRow[] {
  const seen = new Set<string>();
  const all: RpcRow[] = [];
  for (const rows of batches) {
    for (const row of rows) {
      if (!seen.has(row.id)) {
        seen.add(row.id);
        all.push(row);
      }
    }
  }

  const views = getViewCounts(all.map((r) => r.id));

  // Group by view count, shuffle within each group, then flatten lowest-first
  const byCount = new Map<number, RpcRow[]>();
  for (const row of all) {
    const c = views[row.id] ?? 0;
    if (!byCount.has(c)) byCount.set(c, []);
    byCount.get(c)!.push(row);
  }

  const sorted = [...byCount.entries()]
    .sort((a, b) => a[0] - b[0])
    .flatMap(([, rows]) => shuffle(rows));

  return sorted.slice(0, n);
}

export async function fetchRandomQuestions(
  uiDifficulty: UiDifficulty,
  categorySlugs: string[],
  n: number,
): Promise<LoadedQuestion[]> {
  if (uiDifficulty === 'Mixed') return fetchMixedQuestions(categorySlugs, n);
  const { min, max } = uiToScoreRange(uiDifficulty);
  const allSelected = categorySlugs.length === 0 || categorySlugs.includes('general');
  const slugs = allSelected ? ['general'] : categorySlugs;

  // Server-side exclusion: ask DB to skip questions the user has already seen.
  const excludeIds = getSeenIds();

  // Over-fetch 2x so we still have some choice between options for within-batch
  // ordering after server-side seen-exclusion.
  const overFetch = n * 2;
  const perCombo = Math.max(1, Math.ceil(overFetch / slugs.length) + 2);
  const batches = await Promise.all(
    slugs.map((slug) =>
      fetchForRange(min, max, slug, perCombo, excludeIds).then((rows) => rows.map((r) => ({ ...r, fetched_for: slug }))),
    ),
  );

  // No silent stale-repeat fallback: if the unseen pool is too small, return a
  // shorter quiz. Setup screen surfaces a pool-size warning before play, and
  // Setup.onPlay uses the actual returned length as the authoritative count.
  // Order: dedupe → pick freshest → slice n → interleave by category → final
  // dedupe sanity check → map.
  const picked = dedupeAndPickFreshest(batches, n);
  const interleaved = interleaveByCategory(picked);

  // Final authoritative dedupe pass — belt-and-braces guarantee that the
  // returned batch has no duplicate question_ids.
  const seenIdsInBatch = new Set<string>();
  const unique: RpcRow[] = [];
  for (const row of interleaved) {
    if (!seenIdsInBatch.has(row.id)) {
      seenIdsInBatch.add(row.id);
      unique.push(row);
    }
  }

  if (unique.length === 0) throw new Error('No questions found — try a different category or difficulty');
  return unique.map(toLoadedQuestion);
}

/**
 * Mixed (2026-12-24, docs/plans/2026-12-24-mixed-curve.md): one fetch per pill per band, then a 50/35/15 curve —
 * easy opener, no hard in the first 3, never two hard in a row, a late stinger. A question returned under two
 * pills in different bands counts in the harder band and keeps that pill's scope. Short pools give a shorter quiz.
 */
async function fetchMixedQuestions(categorySlugs: string[], n: number): Promise<LoadedQuestion[]> {
  const allSelected = categorySlugs.length === 0 || categorySlugs.includes('general');
  const slugs = allSelected ? ['general'] : categorySlugs;
  const excludeIds = getSeenIds();
  const perCombo = Math.max(1, Math.ceil((n * 2) / slugs.length) + 2);
  const batches = await Promise.all(
    slugs.flatMap((slug) =>
      BANDS.map((band) => {
        const { min, max } = uiToScoreRange(band);
        return fetchForRange(min, max, slug, perCombo, excludeIds).then((rows) =>
          rows.map((r) => ({ row: { ...r, fetched_for: slug } as RpcRow, band })),
        );
      }),
    ),
  );
  const best = new Map<string, { row: RpcRow; band: Band }>();
  for (const b of batches) for (const it of b) {
    const prev = best.get(it.row.id);
    if (!prev || harderBand(prev.band, it.band) !== prev.band) best.set(it.row.id, it);
  }
  const views = getViewCounts([...best.keys()]);
  const pools: Record<Band, RpcRow[]> = { Easy: [], Medium: [], Hard: [] };
  for (const band of BANDS) {
    const rows = [...best.values()].filter((it) => it.band === band).map((it) => it.row);
    pools[band] = freshestRoundRobin(rows, (r) => views[r.id] ?? 0, (r) => r.fetched_for ?? '', shuffle);
  }
  const arranged = arrangeMixed(pools, n, (r) => r.category_slug);
  if (arranged.length === 0) throw new Error('No questions found — try a different category or difficulty');
  return arranged.map((a) => toLoadedQuestion(a.item));
}

// Phase 999.24 (2026-12-18): drill-down picker data (migration 00058).
export type CategoryChild = { slug: string; name: string; question_count: number; has_children: boolean };
export type TrailRow = { depth: number; slug: string; name: string; parent_slug: string | null };

/** Direct children of a category with published-question counts (whole subtree). */
export async function fetchCategoryChildren(parentSlug: string): Promise<CategoryChild[]> {
  const { data, error } = await supabase.rpc('category_children', { p_parent_slug: parentSlug });
  if (error) throw error;
  return (data ?? []) as CategoryChild[];
}

/** Ancestors of a category, root first, ending with the category itself. Empty if unknown. */
export async function fetchCategoryTrail(slug: string): Promise<TrailRow[]> {
  const { data, error } = await supabase.rpc('category_trail', { p_slug: slug });
  if (error) throw error;
  return (data ?? []) as TrailRow[];
}

/** How many of this device's played questions sit under a category ('general' = all). */
export async function countSeenInCategory(slug: string): Promise<number> {
  const ids = getSeenIds();
  if (ids.length === 0) return 0;
  const { data, error } = await supabase.rpc('count_seen_in_category', { p_slug: slug, p_ids: ids });
  if (error) throw error;
  return (data as number) ?? 0;
}

/**
 * Attach a breadcrumb trail to each question (999.24). Never throws: on any failure the
 * questions come back unchanged and Play falls back to the root category label.
 */
export async function withCategoryTrails(questions: LoadedQuestion[]): Promise<LoadedQuestion[]> {
  try {
    const qs = questions.filter((q) => q.scope_slug);
    if (qs.length === 0) return questions;
    const { data, error } = await supabase.rpc('question_breadcrumbs', {
      p_ids: qs.map((q) => q.id),
      p_scopes: qs.map((q) => q.scope_slug),
    });
    if (error || !Array.isArray(data)) return questions;
    const byId = new Map<string, { trail: string[]; root: string | null }>();
    for (const row of data as { question_id: string; trail: string[]; root_slug?: string | null }[]) {
      if (row && Array.isArray(row.trail) && row.trail.length > 0) byId.set(row.question_id, { trail: row.trail, root: row.root_slug ?? null });
    }
    return questions.map((q) => {
      const b = byId.get(q.id);
      return b ? { ...q, category_trail: b.trail, ...(b.root ? { display_root_slug: b.root } : {}) } : q;
    });
  } catch {
    return questions;
  }
}
