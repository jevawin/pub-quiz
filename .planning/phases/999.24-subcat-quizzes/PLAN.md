# 999.24 — Sub-category quizzes: build plan (2026-12-18)

Design: ROADMAP.md §999.24 (agreed with Jamie 2026-12-18). Functional mockup: `docs/mockups/subcat-picker.html`.
Branch: `subcat-quizzes`. Ship = merge to `main` (Cloudflare builds every push; check the branch preview URL first,
see CLAUDE.md "Cloudflare preview URL lookup").

## Facts this plan rests on (and how they were established)
- `random_published_questions_excluding` / `count_available_questions` (00054) accept any slug, walk its subtree and
  prefer the chosen cat's score row — READ from SQL, **not yet run with a sub slug → Task 0 tests it first.**
- Each question's header on Play shows its ROOT category (RPC returns `root_slug`) — unchanged, fine.
- `save_quiz_session.p_category_slug` is free text (00044) — sub slugs need no DB change.
- Top level keeps `CATEGORY_OPTIONS` (icons) + `counts_by_root_category` (per-difficulty counts). Only sub levels use the new RPC.

## Task 0 — Prove the server side with a sub slug (read-only, ~10 min)
Call both RPCs as anon with `p_category_slug='chemistry'` (Mixed 0..100) and a 3rd-level slug. Expect rows only from
that subtree, count ≈ the mockup's count. If not → stop and re-plan.

## Task 1 — Migration 00058: picker RPCs (~30 min)
- `category_children(p_parent_slug text)` → `slug, name, question_count, has_children` for the parent's direct children.
  `question_count` = distinct PUBLISHED questions in the child's subtree. `has_children` = has ≥1 child with count ≥ 10.
- `category_trail(p_slug text)` → the slug's ancestors root→self (`slug, name`), for deep links + the header path.
- `count_seen_in_category(p_slug text, p_ids uuid[])` → how many of the device's seen IDs are in that subtree
  (seen IDs live only in localStorage `pq_seen_questions`, so the server must do the category match).
- All three `stable security definer`, `set search_path = public`; `grant execute … to anon, authenticated`. No new tables
  (00045 rule). Check `get_advisors security` after applying.
- Hide-under-10 is done CLIENT-side (constant `SUBCAT_MIN_QUESTIONS = 10`) so it can be tuned without a migration.
- Integration test in `rls.integration.test.ts` style: anon can call both; counts > 0 for `science`.

## Task 2 — Picker state as a pure module `lib/picker.ts` + unit tests (~30 min)
State `{ path: {slug,name}[], picked: Set<string> }` (empty `picked` = "All").
- `toggle(slug)`; unticking the last = All. (Ticking every item does NOT collapse to All — removed 2026-12-18: single-child levels became unpickable, and the parent can hold more Qs than its children.)
- `drillInto(node)` / `back()` both reset `picked` to All.
- `quizSlugs(state)` = picked slugs, or `[parentSlug]` when All inside a level, or `['general']` at top-level All.
- `difficultyLocked(state)` = `path.length > 0` (Mixed only for subs).
- `describe(state, difficulty, count)` = the Play sub-line ("All Science & Maths · Mixed · 10 questions",
  "Chemistry · Mixed · 10 questions", "3 categories · Easy · 10 questions").

## Task 3 — Setup picker UI (~45 min)
- Keep the existing pill look (tick icon, root icon at top level, label, count, same colours, wrap).
- Pill with children: chevron INSIDE the pill, NO divider. Build it as one rounded wrapper holding two buttons
  (tick area + chevron) — never a button inside a button. Chevron `aria-label="Open <name>"`.
- Sub-level pills: no icon. Hide children with < 10 Qs. Loading = existing pulse skeleton.
- Card header at sub levels: `‹ Back` + path (e.g. "Science & Maths › Chemistry"). Top level unchanged ("Categories").
- Difficulty card: inside a sub level force Mixed, disable the other pills, one muted line
  "Sub-category quizzes are Mixed difficulty for now." Going back to top level restores the previous choice.

## Task 4 — Floating Play + rename (~20 min)
- Remove the TOP Play button and its summary line. One Play button fixed to the bottom, BLACK (`neutral-900`), safe-area
  padding, with the `describe()` text as a smaller sub-line. Add bottom padding so the last card isn't hidden.
- Pool warning stays above the cards. Privacy line + "played and hidden / Clear memory" stay in the page.
- "Trivia Quiz" → "Pub Quiz" in the Setup `<h1>` and `index.html` `<title>`.

## Task 4b — Per-level "played" line (Jamie, 2026-12-18) (~20 min)
- The "N questions played and hidden" line counts only the level you're in: "30 played in Science & Maths"
  (top level = all, as today). Uses `count_seen_in_category` with the current parent slug (or the picked slugs?
  → decided: the LEVEL, i.e. the parent you're inside). Refetch on drill/back and after Clear memory.
- "Clear memory" clears EVERYTHING (as today) — Jamie 2026-12-18. Inside a sub level it first asks to confirm:
  "This clears all N played questions, not just Science & Maths. Clear all?" [Cancel] [Clear all].
  At top level, also confirm ("Clear all N played questions?").

## Task 5 — Deep links (~20 min)
- `?cat=` may now hold sub slugs. Validate against the DB: roots via `isValidCategory`; anything else via
  `category_trail`. All slugs must share one parent, else fall back to All. Opens the picker at that level.
- Share URLs from End keep using `config.category` (already the joined slugs).

## Task 6 — Tests + verify (~30 min)
- Update `Setup.test.tsx` (one Play button now; drill/back; Mixed lock; rename) and `e2e/happyPath.test.tsx`.
- `npm run test:run` green, typecheck + lint clean.
- Push branch → get preview URL → headless phone-size screenshots of: top level, Science level with Chemistry ticked,
  a 3rd level, a played sub quiz. Send Jamie the preview URL. Merge only on his OK.

## Task 7 — Docs (~10 min)
ROADMAP 999.24 status + this file's outcome; pub-quiz memory note; take down `quiz-preview.evawin.uk`
(`scripts/cf-preview.py --delete`, on the Opti) once Jamie has seen the real preview.

## Later (not this phase)
- Backfill the missing 2nd-level rows (7,038 Qs, measured 2026-12-18) → then allow Easy/Medium/Hard for subs.
- Lucide icon mapping per sub-category, custom SVGs only for gaps.

## Outcome (2026-12-18)
- Task 0 PASSED (anon): `chemistry` → 47 rows, all in its subtree; `agatha-christie` (3rd level) → 74.
- 00058 applied via MCP; anon-tested: Science children match the mockup counts; trail + seen-count correct.
  Advisors: the 3 new functions show as "anon can execute SECURITY DEFINER" — intended, same as the quiz RPCs;
  they expose only category names + published-question counts.
- Front-end on branch `subcat-quizzes`: `lib/picker.ts` (7 unit tests), Setup rewrite, 9 new Setup tests,
  stale "Science" label tests fixed, e2e updated. Suite: 197 pass; 1 FAILS that predates this work
  (`Play.test.tsx` "Lock In confirms…": explanation text not found — Play.tsx changed earlier on 2026-12-18; not touched here).
- Verified on the branch preview (headless, 390×844): top level, Science › Chemistry → Play loads 10 Chemistry Qs,
  3rd level (Literature › Detective Novels), Back resets to All, `?cat=chemistry,physics` deep link, Clear-all confirm. No page errors.
- Preview alias: https://subcat-quizzes-quiz.jevawin.workers.dev
- MERGED to main 2026-12-18 (squash 6545cca, Jamie OK); live check on quiz.evawin.uk passed; quiz-preview.evawin.uk taken down.
- Later in the same session (Jamie's preview feedback): full-width rows (count + chevron right), tighter card padding,
  '&' for ' and ' in display names, 26 long names shortened (00059, also skips hidden cats in the picker),
  level total in the All row, single-child levels pickable (no collapse-to-All), Play breadcrumb
  root › … › deepest category in scope (00060 `question_trails`) + Play card padding matches the picker.
