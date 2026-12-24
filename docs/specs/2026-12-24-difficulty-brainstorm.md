# Difficulty scoring — brainstorm (2026-12-24)

Trigger: family games "too niche / too hard" (kitsune on Mixed head-to-head). Fixed first: band misfiling bug (00062).
Three Fable agents, different lenses, no data access (reasoning only, not tested).

## Data facts (measured 2026-12-24)
- 10,735 plays over 8 months, 7,620 questions (~1.4 each), ~27 devices; one device ~4.7k since Nov (Jamie's friend, 100/day).
- No (question, category) pair near n=30. LLM GK estimates vs observed roughly in line after the 25% guess floor.
- Kitsune "what animal is a kitsune?": GK 70 (too generous), japanese-mythology 90, yokai 92.

## Converging ideas
1. **Niche ≠ hard.** Add a separate REACH/familiarity axis: "% of UK adults who've ever met this topic" (exposure tiers:
   primary-school / soap / broadsheet / enthusiast / specialist). Gate Easy/Medium/Mixed on high reach. P(correct) = exposure ×
   recall + guess floor. (design + LLM agents)
2. **Per-question per-category observed % will never be learnable** (~1.5M answers needed; ~400k even for one score each).
   Instead: one difficulty per question + a learned audience shift per category/subtree (Rasch with 0.25 guess floor,
   hierarchical; LLM logit as prior). Data learns subtree offsets in weeks, items never. Drop the hard n=30 switch. (stats)
3. **Calibrate the LLM against plays** (zero calls): fit logit(observed) ~ a + b·logit(LLM) + root + depth (+ device). Slope
   < 1 = overconfident. Tree depth likely a strong free feature. (stats + LLM)
4. **Family gold set**: 200-300 stratified questions answered blind, marking knew / guessed / never heard of it — the only
   yardstick to tell if any change helps. (LLM)
5. **Mixed = a curve, not thirds**: ~50/35/15, easy opener, one late stinger, never two hard in a row. (design)
6. **Depth-of-pick rule**: a question only eligible if the picked pill is within N levels of its leaf (or reach is high). (design)
7. **One-tap "never heard of it"** on the reveal screen; with few players treat as a veto feeding reach, not a statistic. (design + stats)
8. Smaller: Wikipedia pageviews (+ Wikidata sitelinks) of the question's key entity as an obscurity feature (US-skewed);
   answer-blind Haiku persona panel for distractor plausibility only; flag questions <25% correct or with one distractor
   attracting answers as miskeyed/ambiguous; log who answers in pass-and-play and option order; H2H same-band pairing.

## Critiques of earlier options
- Elo ≈ the Rasch model with worse uncertainty. Pairwise LLM ranking needs anchors with real results (use the gold set).
- Answer time is confounded by reading length.
