# Spec: "reach" (topic familiarity) + Mixed difficulty curve (2026-12-24)

Status: v2 after Fable spec review (2026-12-24). Tier: Part A Normal (app only); Part B Risky (column + RPC + pipeline).
Background: `2026-12-24-difficulty-brainstorm.md`. Prerequisite done: migration 00062 (bands use the GK score in All
mode), applied to prod 2026-12-24 10:5x.

## Problem
Family games feel "too niche or too hard" (Jamie 2026-12-24: "kitsune and other super niche things ... no one knew").
Two causes, one number:
- **Niche** = nobody at the table has heard of the topic (kitsune, yokai). Nothing to reason from. **Part B fixes this.**
- **Hard** = familiar topic, tricky detail. Fine in moderation. **Part A fixes the amount of this.**
Mixed is heavy on hard: solo Mixed draws uniformly over 0-100 (All after 00062: ~28% easy / 42% medium / 30% hard);
head-to-head Mixed is a third each.
**Part A alone can make NICHE worse**: a mis-scored niche question (kitsune GK 70 = Easy) becomes more likely when Easy
rises to 50%. So Part A must not be judged on the niche complaint, and Part B is the real fix.

Measured 2026-12-24 (360 questions with ≥3 distinct players): GK estimate vs human % correct Spearman 0.44. Blind model
answering (Haiku/Sonnet, no options) ≈ 0.1 / 0.0 — rejected as a signal. Baseline session score (58% on mixed/general)
predates 00062: re-measure from 2026-12-24 before judging anything.

## Goals
1. A Mixed game should feel like a good pub quiz: most questions gettable, a few stingers.
2. In All / GK, never serve a topic most of the table has never heard of on Easy/Medium.
3. A player who deliberately picks a niche sub-pill (Japanese yokai) still gets niche questions.
Success: Mixed + All sessions average 60-70% correct (post-00062 baseline first); the family says it feels fair.

## Part A — Mixed curve (app only)
- Constant in `apps/web/src/lib/difficulty.ts`: `MIXED_MIX = { Easy: 0.5, Medium: 0.35, Hard: 0.15 }`.
  Per-quiz targets: `E = round(0.5n)`, `H = max(1, round(0.15n))`, `M = n − E − H` (sums to n for every n ≥ 3).
- **Solo** (`fetchRandomQuestions`, Mixed): one fetch PER BAND per slug (as head-to-head does), each band fetching
  **at least n rows** (not its share), so a pool that is mostly one band still fills the quiz from that surplus with no
  second round trip. Take targets per band; a shortfall is filled from the next EASIER band first, then harder. The
  quiz may still come back short (existing behaviour; setup screen warns).
- **Multi-pill:** a question returned under two pills in different bands counts in the HARDER band. Within a band:
  freshest-first (existing view-count rule), round-robin across pills.
- **Ordering (best effort, in this precedence):** (1) never two hard in a row; (2) no hard in the first 3; (3) Q1-2
  easy; (4) one hard in the final third; (5) category interleave. If shortfall fill made the quiz mostly hard (small
  sub-pill), the rules degrade in that order — never throw. Property tests assert each rule only when it is feasible
  (e.g. rule 1 needs hard ≤ ⌈n/2⌉).
- **Head-to-head** (`fetchHeadToHeadQuestions`, Mixed only): same targets over PAIRS; a pair is one band (`pairKey`
  already buckets band+category). Same ordering over pairs. Sudden-death reserve pairs: Medium for Mixed (the Medium
  fetch must cover the reserve too); if no Medium pair exists, the nearest band (easier first). Non-Mixed h2h unchanged.
- `countAvailableQuestions` unchanged (0-100 for Mixed; the warning stays approximate).
- Tests: unit/property tests for targets, shortfall, multi-pill band choice, each ordering rule, h2h shares + reserve.

## Part B — Reach
**Definition:** `reach` 0-100 = "% of UK adults who have ever come across the question's TOPIC at all" (kitsune /
Japanese folklore spirits — not the specific fact). Category-independent, one per question.

**Rubric tiers (prompt, rotating examples):** 90+ everyday / primary school (the Moon, Shakespeare); 70-89 soap-and-
tabloid (Harry Potter, the Beatles); 45-69 broadsheet / GCSE (photosynthesis, the Tudors); 20-44 enthusiast (Dota 2,
Norse sagas beyond Thor); <20 specialist (yokai taxonomy, Latin binomials).

**Producer:** a new pipeline step through `callClaude` (`pipeline/src/lib/claude-cli.ts`, tool-isolated), Sonnet,
batched ~25 questions per call so judgements are relative. Input: question, correct answer, category trail. Output
`{id, reach}`; validate ids ⊆ batch and reach integer 0-100, retry missing ids once, twins (same `fact_key`) get one
shared score (median). New questions: after the calibrator. Bank: one-off backfill, 16.2k ≈ 650 calls, paced by the
usage budget (est. 1-3 nights).

**Probe gate (before any schema work; scratch file only):** score (i) 40 hand-picked niche questions (kitsune etc.),
(ii) 40 household-name controls, (iii) 100 random questions twice in different batch mixes, (iv) the 360 played ones.
Pass only if: ≥35/40 niche score < 50; ≥90% of controls score ≥ 50; ≥90% of the re-scored 100 within ±10; and the
projected pool impact (share of Easy/Medium removed per root in All) is reported and Jamie accepts it after eyeballing
~40 questions in the 40-60 band (where decisions flip). Spearman vs plays (iv) is reported for information only — with
3-5 plays per question mostly from strong players, 0.44 vs 0.47 is noise.

**Storage:** `questions.reach smallint null`, `reach_at timestamptz null`. Expand-only. Anon can read it (columns
inherit `questions`' grants): acceptable — a non-sensitive editorial score on already-public published rows;
INVARIANTS #2 intact.

**Selection — chosen design (reviewer's simpler option): reach CAPS the general-knowledge score inside the RPC.**
In 00062's `scored` CTE, when the chosen score row is the GK row, effective score =
- reach NULL → GK score unchanged (gradual rollout);
- reach < 25 → question excluded wherever the GK row would decide it (All, GK pill, and the GK fallback for pills
  without their own row) — same meaning as "no GK row" today;
- reach < 50 → `least(GK score, 33)` (at most Hard);
- else GK score.
Rows for real category pills are untouched, so a yokai sub-pill still serves kitsune at its own score (goal 3).
Root pills with their own row are untouched too (reviewer: a 50 gate would starve Mythology/gaming roots); revisit
after the backfill of top-level scores, using pool-impact numbers.
- Same CASE in `count_available_questions` and `random_published_questions_excluding`; `seen_facts` / `one_per_fact`
  verbatim (INVARIANTS #1); `security definer`, `search_path`, grants re-stated explicitly. Signatures unchanged, so
  no app change and no PostgREST overload ambiguity.
- Thresholds live in SQL (a migration to retune; cheap).
- Known mismatch: `counts_by_root_category` / `category_children` counts ignore reach (they already ignore bands).
**Rollback:** re-run the 00062 function bodies (instant; data stays).

## Out of scope (later; in the brainstorm doc)
"Never heard of it" button (needs Jamie's reveal-screen design call) · fitting AI scores to plays · Rasch/rating model
· family gold set · backfilling top-level category scores.

## Order and effort
1. Part B probe (~180 + 360 scorings ≈ 25 calls): ~30-45 min + Jamie's eyeball. Done first: it decides whether Part B exists.
2. Part A: plan → Opus plan review → build/tests → Opus build review + /code-review → preview → "ship". ~1.5-2 h.
3. If the gate passes: column migration + producer + backfill + RPC migration, Risky-tier reviews. ~3 h + 1-3 nights.

## Open questions for Jamie
1. Mix 50/35/15 OK?
2. Reach thresholds 25 (drop from All) / 50 (cap at Hard) OK as a starting point?

## Probe results (2026-12-24, Sonnet, batches of 25, scratch only)
Jamie confirmed the 50/35/15 mix (2026-12-24). Gate vs result:
- Niche (40 published questions with no GK row) scored < 50: **32/40 — FAIL** (needed 35). Median 30; 14 < 25.
  Caveat: "no GK row" is itself an AI label; some of the set are not niche (e.g. Caesar salad's birthplace).
- Controls (GK ≥ 90) scored ≥ 50: **38/40 — PASS** (misses: Mary Anning tongue-twister 45, rugby ball shape 30).
- Stability, 100 random re-scored in another batch mix, within ±10: **80/100 — FAIL** (needed 90). Median diff 5.
- Kitsune: 30 → capped to Hard, stays in All.
- Played (360, ≥3 players): reach < 50 → humans 46-49% correct (n=54); reach ≥ 50 → 74% (n=306). Spearman: GK 0.44,
  reach 0.38, GK capped by reach 0.44 (info only).
- Pool impact (random 100): of 55 GK easy+medium, 12 capped to Hard (22%), 3 dropped from All.

### Probe round 2: averaging two runs (Jamie chose option 1)
- Averaged niche < 50: 33/40. The 7 above 50 are mislabelled, not misses: F1's most-champions country, On the Buses,
  The Walking Dead's creator, the 7-Eleven Kwik-E-Mart stunt, smallpox, F1 constructors, "which OS came first".
  Read as a pass on the intended meaning.
- Averaged controls ≥ 50: 38/40 (pass). Kitsune averaged 27.5 (capped at Hard).
- Stability within ±10: averaged pairs 90/100 (pass); but a fresh single-vs-single pair also gave 88/100 (the first
  round's 80 was unlucky). Band decisions (drop/cap/ok) still flip on 18/100 averaged vs 16/100 single: borderline
  questions near 25/50 stay borderline. **Averaging buys ~nothing → the backfill scores ONCE (~650 calls, not 1,300).**
