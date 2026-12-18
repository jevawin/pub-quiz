// Phase 999.24 (2026-12-18): drill-down category picker state. Pure, no React, no I/O.
// One level at a time: either the top level (roots) or the children of ONE parent. Levels never mix.
// `picked` empty = "All" at the current level. Drilling in or going back always resets to All.
import type { UiDifficulty } from './difficulty';

export type Crumb = { slug: string; name: string };
export type PickerState = { path: Crumb[]; picked: ReadonlySet<string> };

/** Sub-categories with fewer published questions than this are hidden. */
export const SUBCAT_MIN_QUESTIONS = 10;

export const initialPicker = (): PickerState => ({ path: [], picked: new Set() });

export const currentParent = (s: PickerState): Crumb | null => s.path[s.path.length - 1] ?? null;
export const isAll = (s: PickerState): boolean => s.picked.size === 0;

/**
 * Tick/untick one item. Unticking the last one returns to All.
 * Ticking EVERY item does NOT collapse to All: the parent can hold questions no child covers
 * (Mathematics 54 vs its only child Famous Mathematicians 28), and with a single child the
 * collapse made that child impossible to pick (bug found by Jamie 2026-12-18).
 */
export function toggle(s: PickerState, slug: string): PickerState {
  const next = new Set(s.picked);
  if (next.has(slug)) next.delete(slug);
  else next.add(slug);
  return { ...s, picked: next };
}

export const selectAll = (s: PickerState): PickerState => ({ ...s, picked: new Set() });

export const drillInto = (s: PickerState, crumb: Crumb): PickerState => ({ path: [...s.path, crumb], picked: new Set() });

export const back = (s: PickerState): PickerState => ({ path: s.path.slice(0, -1), picked: new Set() });

/** Slugs to send to the quiz RPCs. */
export function quizSlugs(s: PickerState): string[] {
  if (!isAll(s)) return Array.from(s.picked);
  const parent = currentParent(s);
  return parent ? [parent.slug] : ['general'];
}

/** Sub-category quizzes are Mixed difficulty only (2nd-level difficulty rows are incomplete). */
export const difficultyLocked = (s: PickerState): boolean => s.path.length > 0;

export function effectiveDifficulty(s: PickerState, chosen: UiDifficulty): UiDifficulty {
  return difficultyLocked(s) ? 'Mixed' : chosen;
}

/** Label for what's picked: "All categories", "All Science & Maths", "Chemistry", "3 categories". */
export function selectionLabel(s: PickerState, nameOf: (slug: string) => string): string {
  if (isAll(s)) {
    const parent = currentParent(s);
    return parent ? `All ${parent.name}` : 'All categories';
  }
  if (s.picked.size === 1) return nameOf(Array.from(s.picked)[0]!);
  return `${s.picked.size} categories`;
}

/** The Play button's sub-line. */
export function describe(s: PickerState, nameOf: (slug: string) => string, difficulty: UiDifficulty, count: number): string {
  return `${selectionLabel(s, nameOf)} · ${effectiveDifficulty(s, difficulty)} · ${count} questions`;
}
