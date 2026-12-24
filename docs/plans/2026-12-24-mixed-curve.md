# Plan: Mixed difficulty curve (Part A of docs/specs/2026-12-24-reach-and-mixed-curve.md)

Tier: Normal (app only, no DB). Jamie confirmed the 50/35/15 mix 2026-12-24.

## New pure module `apps/web/src/lib/mixed.ts`
- `type Band = 'Easy' | 'Medium' | 'Hard'`; `MIXED_MIX` constant lives in `difficulty.ts` and is re-used.
- `mixedTargets(n)`: n ≤ 0 → all 0. `H = n >= 3 ? max(1, round(0.15n)) : 0`, `E = round(0.5n)`, `M = n − E − H`;
  if M < 0 then `E += M; M = 0`. (n=5 → 3/1/1, n=10 → 5/3/2, n=15 → 8/5/2, n=20 → 10/7/3.)
- `FILL_ORDER`: Easy short → [Medium, Hard]; Medium short → [Easy, Hard]; Hard short → [Medium, Easy]
  ("easier first, then harder"; Easy has no easier).
- `takeByTargets<T>(byBand: Record<Band, T[]>, targets)`: take `targets[b]` from the front of each band; then for
  each band still short, in the order Hard, Medium, Easy, top up from FILL_ORDER bands' leftovers. Returns
  `{ item, band }[]` with each item's OWN band (so ordering knows what is really hard). Never more than total wanted.
- `bandSequence(counts: Record<Band, number>, rand)`: builds the label sequence of length N = sum:
  1. Hard positions: try start s=3 with gap ≥ 2; if capacity `ceil((N−s)/2)` < H, s=0 gap ≥ 2; if still short,
     put the overflow hards at the end contiguously (rules degrade, never throw). With gap ≥ 2 and H ≥ 2: positions
     spread evenly over [s, N−1] (last = N−1, so the stinger is the final question); H = 1: position
     `max(s, ceil(2N/3))` clamped to N−1 (final third).
  2. Remaining slots in order: first two non-hard slots get Easy if any Easy left; the rest get the remaining
     Easy/Medium labels shuffled with `rand`.
- `orderByBands<T>(items: {item:T, band}[], seq, catOf, rand)`: fill `seq` slot by slot; for each slot pick from that
  band's pool the first item whose `catOf` differs from the previous emitted (else the first). Pools pre-shuffled
  by caller order (freshest-first preserved: pools keep input order).
- `pickBand(existing, incoming)`: harder band wins (Hard > Medium > Easy) — used by both dedupes.

## Solo — `fetchRandomQuestions` (questions.ts)
- Non-Mixed: unchanged.
- Mixed: per slug × band (Easy/Medium/Hard) call `fetchForRange` with `perCombo = max(1, ceil(2n / slugs.length) + 2)`
  (≥ n per band for one slug, as the spec's review asked). Dedupe by id, harder band wins. Per band: freshest-first
  (existing view-count tiers, shuffled within tier) then round-robin by `fetched_for` (so multi-pill picks spread).
  `takeByTargets(…, mixedTargets(n))` → `bandSequence` → `orderByBands(catOf = category_slug)` → final dedupe → map.
  Short pools still return a shorter quiz; empty still throws the same error.

## Head-to-head — `fetchHeadToHeadQuestions` + `buildPairs` (h2h.ts)
- Fetch: when Mixed, `perCombo = max(4, ceil(need·2 / slugs.length) + 2)` per band (not divided by 3 bands): pairing
  needs two same-bucket questions, so thin bands starve otherwise. Non-Mixed unchanged.
- Dedupe: harder band wins (today first-seen = easier wins).
- `buildPairs(items, perTeam, reserves, rand, mixed = false)`: unchanged when `mixed` false. When true: bucket
  queues as today but grouped per band; take `mixedTargets(perTeam)` pairs per band round-robin over that band's
  bucket queues, top up shortfalls with FILL_ORDER; reserves = up to `reserves` pairs from leftover Medium, then Easy,
  then Hard. Rounds ordered by `bandSequence` + `orderByBands` with `catOf` (pair category). Same-category guarantee
  inside a pair is unchanged (bucket = band + category).
- `fetchHeadToHeadQuestions` passes `mixed = uiDifficulty === 'Mixed'`.

## Tests (vitest, TDD)
- `mixed.test.ts`: targets for n = 1..30 sum to n and match the table; takeByTargets fill order + never exceeds;
  property loop over N 3..30 and every feasible H: no two hard adjacent, no hard in the first 3, Q1-2 easy when
  ≥ 2 easy exist, a hard in the final third when H ≥ 1; infeasible inputs (H > ⌈N/2⌉) still return length N without
  throwing; orderByBands category interleave.
- `questions.test.ts`: Mixed now makes 3 calls per slug (update the existing 0..100 test), returns ~50/35/15 when
  pools are full, fills from easier when Hard is empty, harder band wins on a cross-band duplicate.
- `h2h.test.ts`: mixed targets over pairs, reserves prefer Medium, pairs stay same-bucket, non-mixed path unchanged.
- Evidence: `npm run test:run`, `npm run build`; preview URL; Jamie plays Mixed solo + H2H on the preview.

## Rollback
Revert the PR (Worker rollback per RUNBOOK). No data touched.
