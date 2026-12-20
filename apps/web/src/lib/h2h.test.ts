import { vi } from 'vitest';
vi.mock('./supabase', () => ({ supabase: {} }));
import { describe, it, expect } from 'vitest';
import { buildPairs, pairKey, cleanNames } from './h2h';
import type { LoadedQuestion } from '@/state/quiz';

const q = (id: string, cat: string): LoadedQuestion => ({
  id, question_text: id, options: ['a', 'b', 'c', 'd'], correctIndex: 0, explanation: null, fun_fact: null,
  category_slug: cat, scope_slug: 'general', display_root_slug: cat,
});
const seq = () => { let i = 0; return () => ((i++ * 0.37) % 1); };

describe('buildPairs', () => {
  it('pairs only within the same category AND band, one per team', () => {
    const items = [
      { q: q('h1', 'history'), band: 'Easy' }, { q: q('h2', 'history'), band: 'Hard' },
      { q: q('h3', 'history'), band: 'Easy' }, { q: q('s1', 'science'), band: 'Easy' },
      { q: q('s2', 'science'), band: 'Easy' }, { q: q('h4', 'history'), band: 'Hard' },
    ];
    const band = Object.fromEntries(items.map((it) => [it.q.id, it.band]));
    const { rounds } = buildPairs(items, 5, 0, seq());
    expect(rounds).toHaveLength(3);
    for (const [a, b] of rounds) expect(pairKey(a, band[a.id]!)).toBe(pairKey(b, band[b.id]!));
  });

  it('gives both teams the same category mix and never reuses a question', () => {
    const items = ['history', 'science', 'sport'].flatMap((c) => Array.from({ length: 6 }, (_, i) => ({ q: q(`${c}${i}`, c), band: 'Medium' })));
    const { rounds, reserves } = buildPairs(items, 5, 3, seq());
    expect(rounds).toHaveLength(5);
    expect(reserves).toHaveLength(3);
    const mix = (t: 0 | 1) => rounds.map((p) => p[t].category_slug).sort().join();
    expect(mix(0)).toBe(mix(1));
    const ids = [...rounds, ...reserves].flat().map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    // round-robin spreads categories: 5 rounds over 3 categories uses all 3
    expect(new Set(rounds.map((p) => p[0].category_slug)).size).toBe(3);
    for (let i = 1; i < rounds.length; i++) expect(rounds[i]![0].category_slug === rounds[i - 1]![0].category_slug && i < 3).toBe(false);
  });

  it('pairs a picked subcategory by its scope, not its root', () => {
    const a = { ...q('a', 'history'), scope_slug: 'tudors' };
    const b = { ...q('b', 'science'), scope_slug: 'tudors' };
    expect(pairKey(a, 'Easy')).toBe(pairKey(b, 'Easy'));
  });

  it('drops an odd one out and returns a shorter game rather than an unfair pair', () => {
    const items = [{ q: q('x', 'history'), band: 'Easy' }, { q: q('y', 'science'), band: 'Easy' }];
    expect(buildPairs(items, 5, 3).rounds).toHaveLength(0);
  });
});

describe('cleanNames', () => {
  it('falls back to defaults for blank names', () => {
    expect(cleanNames(['  ', 'Kristina '])).toEqual(['Team A', 'Kristina']);
  });
});
