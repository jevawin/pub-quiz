import { describe, it, expect } from 'vitest';
import {
  mixedTargets, takeByTargets, hardPositions, bandSequence, orderByBands, arrangeMixed, freshestRoundRobin,
  harderBand, type Band,
} from './mixed';

const seq = (seed = 1) => { let x = seed; return () => { x = (x * 9301 + 49297) % 233280; return x / 233280; }; };

describe('mixedTargets', () => {
  it('matches the 50/35/15 table', () => {
    expect(mixedTargets(5)).toEqual({ Easy: 3, Medium: 1, Hard: 1 });
    expect(mixedTargets(10)).toEqual({ Easy: 5, Medium: 3, Hard: 2 });
    expect(mixedTargets(15)).toEqual({ Easy: 8, Medium: 5, Hard: 2 });
    expect(mixedTargets(20)).toEqual({ Easy: 10, Medium: 7, Hard: 3 });
  });
  it('always sums to n, never negative, no hard below 3', () => {
    for (let n = 0; n <= 50; n++) {
      const t = mixedTargets(n);
      expect(t.Easy + t.Medium + t.Hard).toBe(n);
      expect(Math.min(t.Easy, t.Medium, t.Hard)).toBeGreaterThanOrEqual(0);
      if (n < 3) expect(t.Hard).toBe(0); else expect(t.Hard).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('takeByTargets', () => {
  it('takes per band and fills a short band easier-first', () => {
    const out = takeByTargets({ Easy: ['e1', 'e2', 'e3', 'e4'], Medium: ['m1', 'm2', 'm3'], Hard: [] }, { Easy: 2, Medium: 1, Hard: 2 });
    expect(out.map((o) => o.item)).toEqual(['e1', 'e2', 'm1', 'm2', 'm3']);
    expect(out.filter((o) => o.band === 'Hard')).toHaveLength(0); // items keep their own band
  });
  it('a short Easy borrows Medium before Hard', () => {
    const out = takeByTargets({ Easy: [], Medium: ['m1'], Hard: ['h1', 'h2'] }, { Easy: 2, Medium: 0, Hard: 1 });
    expect(out.map((o) => o.item)).toEqual(['h1', 'm1', 'h2']);
  });
  it('never returns more than wanted, nor duplicates', () => {
    const out = takeByTargets({ Easy: ['a', 'b'], Medium: ['c'], Hard: ['d', 'e', 'f'] }, { Easy: 1, Medium: 1, Hard: 1 });
    expect(out).toHaveLength(3);
    expect(new Set(out.map((o) => o.item)).size).toBe(3);
  });
});

describe('hardPositions / bandSequence rules', () => {
  it('worked examples', () => {
    expect(hardPositions(10, 2)).toEqual([3, 9]);
    expect(hardPositions(20, 3)).toEqual([3, 11, 19]);
    expect(hardPositions(5, 2)).toEqual([2, 4]); // falls back to start 2, not 0
  });
  it('holds every rule whenever it is feasible (N 3..30, all H)', () => {
    const r = seq(7);
    for (let N = 3; N <= 30; N++) {
      for (let H = 0; H <= N; H++) {
        for (let E = 0; E <= N - H; E += Math.max(1, Math.floor((N - H) / 4))) {
          const counts = { Easy: E, Medium: N - H - E, Hard: H };
          const s = bandSequence(counts, r);
          expect(s).toHaveLength(N);
          expect(s.filter((b) => b === 'Hard')).toHaveLength(H);
          expect(s.filter((b) => b === 'Easy')).toHaveLength(E);
          const hards = s.map((b, i) => (b === 'Hard' ? i : -1)).filter((i) => i >= 0);
          if (H <= Math.floor((N - 1) / 2) + 1) for (let i = 1; i < hards.length; i++) expect(hards[i]! - hards[i - 1]!).toBeGreaterThanOrEqual(2);
          if (H >= 1 && H <= Math.floor((N - 4) / 2) + 1) expect(hards[0]).toBeGreaterThanOrEqual(3);
          if (H >= 1) expect(hards[hards.length - 1]).toBeGreaterThanOrEqual(Math.floor((2 * N) / 3));
          if (H >= 1 && H <= Math.floor((N - 4) / 2) + 1 && E >= 2) expect(s.slice(0, 2)).toEqual(['Easy', 'Easy']);
        }
      }
    }
  });
  it('a mostly-hard small pool never throws and keeps every hard', () => {
    expect(bandSequence({ Easy: 1, Medium: 0, Hard: 4 }, seq())).toHaveLength(5);
    expect(hardPositions(5, 4)).toEqual([0, 2, 3, 4]);
  });
});

describe('orderByBands / arrangeMixed', () => {
  it('interleaves categories within the band layout', () => {
    const items = [
      { item: { id: 'a', c: 'x' }, band: 'Easy' as Band }, { item: { id: 'b', c: 'x' }, band: 'Easy' as Band },
      { item: { id: 'c', c: 'y' }, band: 'Easy' as Band },
    ];
    expect(orderByBands(items, ['Easy', 'Easy', 'Easy'], (t) => t.c).map((t) => t.id)).toEqual(['a', 'c', 'b']);
  });
  it('a full pool gives 50/35/15 in a valid order', () => {
    const mk = (b: string, k: number) => Array.from({ length: k }, (_, i) => ({ id: `${b}${i}`, c: `cat${i % 4}` }));
    const out = arrangeMixed({ Easy: mk('e', 20), Medium: mk('m', 20), Hard: mk('h', 20) }, 10, (t) => t.c, seq(3));
    expect(out.map((o) => o.band).filter((b) => b === 'Hard')).toHaveLength(2);
    expect(out.map((o) => o.band).filter((b) => b === 'Easy')).toHaveLength(5);
    expect(out[0]!.band).toBe('Easy');
    expect(out.slice(0, 3).some((o) => o.band === 'Hard')).toBe(false);
  });
});

describe('harderBand / freshestRoundRobin', () => {
  it('harder wins', () => {
    expect(harderBand('Easy', 'Hard')).toBe('Hard');
    expect(harderBand('Medium', 'Easy')).toBe('Medium');
  });
  it('keeps unseen before seen and round-robins pills inside a tier', () => {
    const rows = [
      { id: 'a1', p: 'a', v: 0 }, { id: 'a2', p: 'a', v: 0 }, { id: 'a3', p: 'a', v: 0 },
      { id: 'b1', p: 'b', v: 0 }, { id: 'b9', p: 'b', v: 2 },
    ];
    const out = freshestRoundRobin(rows, (r) => r.v, (r) => r.p, (x) => [...x]).map((r) => r.id);
    expect(out).toEqual(['a1', 'b1', 'a2', 'a3', 'b9']);
  });
});
