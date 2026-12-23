# Development rigour — spec (DRAFT for review), 2026-12-20

Decided with Jamie in chat 2026-12-20. Goal: as the quiz gets more players, no change reaches
production without passing the same gates, and a bad release can be undone in a minute.

**Decisions already made**
- Staging DB = **local Supabase (CLI, Docker)** rebuilt from the repo's migrations, for CI and e2e.
  Preview/staging sites read the PRODUCTION questions with telemetry writes OFF. No second hosted
  project, no move to D1 (rejected: weeks of rewrite of 24 RPCs/RLS/anon auth/pipeline; D1 bills rows
  *scanned*, which random selection over 34k questions would burn).
- Build it as a **shared kit** (process skills in `jevawin/skills`) applied to pub-quiz first.
- Reviews: **Opus writes the spec, Fable reviews it; fresh Opus reviews the plan; Sonnet helpers build;
  fresh Opus + `/code-review` review the build; Fable again only for releases touching the DB,
  migrations or INVARIANTS.**
- **Claude merges** to `main` once CI is green AND Jamie has said "ship" for that change.

**Facts measured 2026-12-20 (not assumed)**
- Every push to `main` deploys prod (Cloudflare Workers Builds). `main` is unprotected; no web CI exists
  (the 3 workflows are pipeline ones, generation disabled).
- ESLint never runs (v9, no flat config).
- **Migration drift:** prod history has 00001–00044 (no 00035), then MCP-timestamped versions
  (`20261111…`–`20261218…`) whose names don't match repo filenames 1:1; repo `00061_question_breadcrumbs`
  is **not in prod's history at all** although the commit says "applied" (so it was applied outside the
  migration system). The repo's 60 files are therefore NOT a trusted recipe for prod's schema.
- Nightly backup = `pg_dump -n public -Fc --no-owner --no-acl` → it does NOT capture grants/RLS-relevant
  ACLs (the 2026-11-11 lockdown is grants).
- Prod DB 91 MB, 34k questions, ~280 plays/day. Docker 29 on the Opti, 82 GB free. No Supabase CLI yet.

## Phases (each ships on its own; each ends with a check that it works)

### P0 — Guardrails (no new tooling)
- Branch protection on `main`: PR required, required status check (from P1), no force-push. Admin bypass
  stays ON for emergencies (logged).
- Repo pre-commit hook blocking commits on `main` (Clumeral's `.githooks/pre-commit`).
- Rule in pub-quiz `CLAUDE.md`: never push to `main`; never apply SQL to prod outside the P3 path.
- **Rollback runbook:** Cloudflare keeps Worker versions — document the one command/dashboard click to
  roll the `quiz` Worker back, and rehearse it once on a harmless version.
- `docs/INVARIANTS.md` (Clumeral format: what / why / guard / how it fails): device seen-history,
  RLS + anon grants (00045 lockdown), the two separate `sb_secret_` keys, telemetry cleanliness,
  the pipeline's tool isolation, Access on `/admin`.

### P1 — CI gate (GitHub Actions, on every PR to `staging` and `main`)
- Fix ESLint (flat config), then: typecheck, lint, unit tests, build.
- Playwright smoke (chromium, mobile viewport) against `vite preview` with Supabase **mocked at the
  network layer** (fixtures of real-shaped rows) — fast, deterministic, writes nothing.
- One required check name for branch protection.

### P2 — Environments
- Branches: `dev/*` / `issue/*` → `staging` → `main` (Clumeral GIT-WORKFLOW, simplified; squash into
  staging, merge-commit into main; post-merge staging sync workflow).
- Every non-main branch ALREADY gets a Cloudflare preview URL (repo CLAUDE.md §"Cloudflare preview URL
  lookup": Workers Builds check-run, `<version>-quiz.jevawin.workers.dev`; with a PR the bot also posts a
  Branch Preview URL). `staging` uses its branch preview URL as the stable one. **To verify:** how the build
  learns its branch (expected `WORKERS_CI_BRANCH`) so `VITE_ENV` can be set.
- Build-time env `VITE_ENV=production|preview`. Non-production builds: no telemetry writes
  (question_plays, quiz_sessions, feedback, recategorisations), a visible "PREVIEW" badge,
  `noindex`. Guarded by a unit test so a preview can never write telemetry.
- Admin pages on previews: off (Access protects only the prod hostnames).

### P3 — Database discipline
1. **Baseline from prod:** dump prod schema WITH grants/policies (schema-only, ACLs included) as
   `00000_baseline.sql`; archive the 60 old files (kept for history, not replayed). Prove it: local
   stack from baseline → schema diff vs prod = empty.
2. **Seed:** a small realistic seed (~300 questions across all roots × bands, categories tree,
   trails) generated from prod by a script, committed, refreshed on demand.
3. **New migrations only as files** (`supabase/migrations/<timestamp>_name.sql`), linted
   (Clumeral `lint-migrations` idea: no DROP without a marker, new table ⇒ RLS + revoke anon).
4. CI job: `supabase start` → apply baseline + new migrations → seed → run the DB-touching e2e
   (incl. RLS tests: anon can't write questions, can only insert telemetry) → stop.
5. **Applying to prod:** only after the PR's CI is green and Jamie says ship, by a script that applies
   exactly the new files and records them in prod's migration history (so drift can't recur).
   **To decide in the plan:** which credential does it (MCP `apply_migration` vs a DB URL with DDL
   rights in `secrets.env`).
- Out of scope v1: the nightly pipeline's data writes (they're content, not schema) — but its CODE
  changes go through the same PR/CI path.

### P4 — QA suite (Playwright)
- **Pairwise matrix** over Setup: mode (solo/h2h) × category level (All / root / subcategory /
  multi-select) × difficulty (Mixed/Easy/Medium/Hard) × count (5/10/15/20) — each pair of values
  covered at least once (~20 runs, not 256), each run plays to the end and asserts count, no
  duplicates, h2h pairing (same category+band per round), end screen.
- Flows: refresh mid-quiz restores; back/review; exit; feedback + recategorise (asserts the write is
  attempted against the mock, never prod); h2h sudden death; pool-warning cases.
- Devices: iPhone viewport + **standalone (home-screen) emulation** with safe-area; desktop Chromium;
  WebKit in a weekly/`main` matrix (Clumeral `ci-matrix`).
- a11y: axe on Setup, Play, End, H2H.
- Visual snapshots: deferred (flaky; revisit after P4 lands).

### P5 — Monitoring
- Daily (Opti cron) prod smoke: load the site headless, start a quiz, see a question — telemetry
  blocked at the network layer; alert via Telegram on failure (`check_pubquiz_site`).
- Client error capture → Worker endpoint → Workers Logs (observability already on); weekly count in
  the digest. No new table.
- Dependabot (weekly, grouped) targeting `main` per Clumeral's rule.

### P6 — The shared process kit (`jevawin/skills`)
Port and generalise Clumeral's `briefing` / `planning` / `da-brief` / `da-plan` / `da-build` +
SELF-REVIEW into project-agnostic skills, plus:
- **Risk tiers** decide the gates:
  - *Trivial* (copy, CSS, docs): branch → CI → preview → ship. No reviews.
  - *Normal* (features): grill → spec (Opus) → **Fable spec review** → plan → **fresh Opus plan
    review** → build (Sonnet helpers, TDD where it fits) → **fresh Opus build review + `/code-review`**
    → preview for Jamie → ship.
  - *Risky* (DB/migrations/auth/INVARIANTS/payment): Normal + **Fable release review** + migration
    rehearsal evidence in the PR.
- "Prove it before claiming it": every "done" carries the command and its output.
- PR template: tier, invariants touched, evidence, preview URL, rollback note.
- Each project supplies only: its INVARIANTS.md, its test commands, its envs.

## Order and size (rough wall clock, Opus-led with Sonnet helpers)
P0 ½ day · P1 1 day · P2 1 day · P3 1–2 days (baseline proof is the unknown) · P4 1–2 days ·
P5 ½ day · P6 1 day. P0→P1→P2 first (they stop the bleeding); P3 before the next migration.

## Open questions for review
0. The repo already has a third process: `CLAUDE.md` mandates **GSD** (`/gsd:quick`, `/gsd:execute-phase`,
   `.planning/`), and its stack section is stale (describes Expo/React Native; the live app is Vite +
   React web on Workers). Proposal: the kit REPLACES GSD for new work (keep `.planning/ROADMAP.md` as the
   backlog), and CLAUDE.md is rewritten to the real stack in P0.
1. Is mocking Supabase in P1/P4 + a real local stack only for DB e2e the right split, or should all
   e2e run on the local stack?
2. Baseline-from-prod vs repairing the 60-file history — any reason to keep replaying history?
3. Preview builds reading prod questions: acceptable, or should previews use a read-only key with
   telemetry RPCs revoked server-side too (defence in depth)?

---

## v2 — after Fable spec review (2026-12-20). These OVERRIDE the phases above where they conflict.

**Blockers accepted (verified on the Opti where marked):**
1. **The dev checkout IS production for the pipeline** (verified: `scripts/pubquiz-lib.sh:6`
   `PQ_ROOT_DEFAULT=…/developer/pub-quiz/pipeline`; 6 pubquiz cron lines incl. the 5-min admin tick).
   → P0: create a deploy worktree (e.g. `~/deploy/pub-quiz`, `main` only, fast-forward pull after each
   merge), repoint `PQ_ROOT_DEFAULT`, do all dev work in the dev checkout. Must land BEFORE any branching.
2. **Migration ↔ deploy ordering** → new INVARIANT, expand/contract: a migration must work with the
   currently-deployed web, Worker AND pipeline; it is applied BEFORE the merge that uses it; destructive
   steps (drop/rename) ship one release later. Every migration PR states its down path. Worker rollback
   never rolls back the DB.
3. **Preview writes: runtime hostname allowlist, fail closed** (replaces build-time `VITE_ENV`).
   Writes + anonymous sign-in only on `quiz.evawin.uk` and exact `quiz.jevawin.workers.dev`; everywhere
   else (previews, localhost, smoke) no `signInAnonymously`, no telemetry, no outbox flush. Gate lives in
   `ensureSessionId`, the writers in `plays.ts` and the outbox. Unit-tested. (Verified: `lib/auth.ts:10`
   calls `signInAnonymously`, which would create prod auth users from previews.)
4. **Baseline done properly:** `supabase db dump` (schema + roles reviewed), marked as already-applied on
   prod with `supabase migration repair` — **never executed against prod**; local `config.toml` `[auth]`
   must enable anonymous sign-in to match; prove parity by diffing `pg_policies`,
   `information_schema.role_table_grants`, functions and extensions (not just `db diff`). Needs a DB
   credential that can dump ACLs — **Jamie to provide the prod DB connection string (postgres role) into
   `secrets.env`; `backup_reader` may be insufficient.** Old migrations archived outside
   `supabase/migrations/`.

**Should-fix accepted:** previews share Worker secrets → INVARIANT + test that `/admin/api/*` without a
valid Access JWT = 401; CI uses `pull_request` only, no secrets (public repo); delete the legacy GitHub
workflows that hold `SUPABASE_SERVICE_ROLE_KEY` (P0); branch protection with **no admin bypass**
(Jamie can untick it in an emergency); P1 also typechecks + tests `pipeline/`; local stack (P3.1) moves
BEFORE P1's DB tests so the existing skipped `rls.integration.test.ts` finally runs; nightly
schema+ACL dump beside the data backup = drift detector; P5 smoke runs on the allowlist-blocked path.

**Cut / defer (proposed — Jamie to confirm):** the `staging` branch (per-PR previews into `main` instead);
the shared kit until the process has run a few weeks on pub-quiz; the pairwise matrix, WebKit, standalone
emulation, client error capture (keep 4–5 core flows + DB-backed no-duplicates and h2h pairing checks).

**Revised order:** P0 guardrails (deploy worktree, branch protection, hook, legacy workflows, CLAUDE.md
rewrite replacing GSD, INVARIANTS, rollback runbook) → P3a local stack + baseline + parity proof →
P1 CI (web + pipeline + RLS tests on local stack) → hostname write-gate → P3b migration path to prod →
P4 core e2e flows → P5 prod smoke + Dependabot.

## v3 — Jamie's decisions on the review (2026-12-20)
- **No `staging` branch**: `dev/*` → per-PR preview → `main` (Claude merges once CI is green AND Jamie says ship).
- **Shared kit deferred**: run the process on pub-quiz for a few weeks first, then extract to `jevawin/skills`.
- **Tests trimmed**: 4–5 core flows + DB-backed no-duplicates and h2h pairing; no pairwise matrix yet.
- **DB credential**: Jamie adds the prod Postgres connection string to `~/secrets.env` himself over SSH as
  `PUBQUIZ_SUPABASE_ADMIN_DB_URL='…'` (single-quoted). P0 does not need it.
- **Next step**: write the implementation plan (P0 first) → fresh Opus plan review → Jamie OK → build.
  Work continues in its own Telegram topic.
