# Development rigour — implementation plan (DRAFT for fresh-Opus review), 2026-12-21

Implements `docs/specs/2026-12-20-dev-rigour.md` (read v2 + v3 at its bottom; they override the original phases).
Order (spec v2 "Revised order"): **P0 guardrails → P3a local stack + baseline → P1 CI → write-gate → P3b prod
migration path → P4 core e2e → P5 monitoring.** P0 is detailed task-by-task; later phases are task lists to be
detailed into their own plan section when P0 ships (they depend on what P0/P3a measure).

Every task ends with a **Check** = a command and the output that proves it. "Done" without that output is not done.

## Facts measured for this plan (2026-12-21, on the Opti)
- Dev checkout `~/developer/pub-quiz` is on `main`, clean, and is the ONLY checkout cron uses:
  `scripts/pubquiz-lib.sh:6` `PQ_ROOT_DEFAULT=/home/jevawin/developer/pub-quiz/pipeline`, sourced by
  night / yield / admin-tick / taxonomy / scores. **`scripts/pubquiz-tag-facts.sh:15` hard-codes the same path**
  (does not use the lib) — must be repointed too. `scripts/tests/test-pubquiz-night.sh:139` names it as well.
- Pipeline state lives outside the checkout (`ADMIN_STATE_DIR`, `.health-state/`); the only git-ignored thing in
  `pipeline/` is `node_modules`. So a fresh clone + `npm ci` is a complete deploy copy.
- Nothing in the pipeline or wrappers runs `git commit/push/pull`.
- The 3 GitHub workflows are all `disabled_manually`; **`gh secret list` is empty** (the old
  `SUPABASE_SERVICE_ROLE_KEY` secret is already gone). `observed-score-refresh.yml` still has a live `schedule:`
  block (disabled, so inert). `main` is unprotected (API 404 "Branch not protected").
- Worker `quiz` = `apps/web/wrangler.jsonc`. `cf` has `cf workers deployments create|get|delete` (no "rollback"
  verb) — rollback = a new deployment at 100% on an older version id. **Not yet tested** (Task 0.7 rehearses it).
- `PUBQUIZ_SUPABASE_ADMIN_DB_URL` is in `secrets.env` but **fails auth** ("password authentication failed for
  user postgres", 2× 30 s apart; password is 19 alphanumerics, no placeholder). It is also **unquoted** (rule:
  single-quote every value). Needed from P3a, not P0.

## P0 — Guardrails (≈ ½ day)

### 0.1 Deploy clone for the pipeline (MUST land first)
- `git clone git@github.com:jevawin/pub-quiz.git ~/deploy/pub-quiz` (a separate clone, not a worktree: a worktree
  can't hold `main` while the dev checkout also has it, and a clone can't be disturbed by dev-side `git switch`).
  `cd pipeline && npm ci`.
- New `scripts/pubquiz-deploy-sync.sh`: in the deploy clone, refuse if not on `main` or dirty; `git fetch` +
  `git pull --ff-only`; `npm ci` in `pipeline/` only if `package-lock.json` changed; skip (exit 0, log) while a
  pipeline run holds its lock / `/run/ai-turns/pubquiz` exists, so code never changes under a running night.
  Cron: hourly at :50 (safety net); Claude also runs it right after every merge.
- Repoint `PQ_ROOT_DEFAULT` and `pubquiz-tag-facts.sh` (make it source the lib) to `~/deploy/pub-quiz/pipeline`;
  update `test-pubquiz-night.sh:139`.
- Docs: `docs/reference/pubquiz-pipeline.md` + CLAUDE.md pub-quiz paragraph + `system/crontab.txt`.
- **Check:** `scripts/tests/test-pubquiz-night.sh` passes; a `DRY_RUN`/stub admin tick runs with `pwd` =
  the deploy path; then the next real 5-min admin tick logs OK; `git -C ~/developer/pub-quiz switch -c dev/x`
  followed by a tick still runs from `main` (then switch back).

### 0.2 Pre-commit hook blocking `main`
- `.githooks/pre-commit` (adapted from clumeral-game's) refusing commits on `main`; `git config core.hooksPath
  .githooks` in the dev checkout (note in CLAUDE.md; per-clone setting). Deploy clone never commits.
- **Check:** a commit on `main` is refused; on `dev/x` it succeeds.

### 0.3 Legacy workflows
- Delete `question-pipeline.yml`, `seed-pipeline.yml`, `observed-score-refresh.yml` (all disabled; the Opti runs
  their jobs). Secrets already gone — nothing to rotate.
- **Check:** `gh workflow list --all` no longer lists them after merge; `gh secret list` still empty.

### 0.4 `CLAUDE.md` rewrite (replaces GSD for new work)
- Real stack (Vite + React web on Workers, `apps/web`, Supabase, Opti pipeline), drop Expo/RN/GSD mandates; keep
  `.planning/ROADMAP.md` as backlog only. Rules: never push to `main`; branch `dev/*` → PR → CI → preview →
  Jamie says ship → Claude merges → run deploy-sync; never apply SQL to prod outside the P3b path; risk tiers
  (trivial / normal / risky) and their review gates from spec P6 (kit itself deferred); "prove it" rule.
- **Check:** Fresh-Opus read of the new CLAUDE.md answers "how do I ship a CSS fix / a migration?" correctly.

### 0.5 `docs/INVARIANTS.md`
- Clumeral format (what / why / guard / how it fails): device seen-history; RLS + anon grants (00045 lockdown);
  two separate `sb_secret_` keys; telemetry cleanliness; pipeline tool isolation; Access on `/admin` **and
  previews share Worker secrets → `/admin/api/*` without a valid Access JWT = 401**; migration expand/contract
  (applied BEFORE the merge that uses it, destructive steps one release later, every migration PR states its down
  path, Worker rollback never rolls back the DB); deploy clone = `main` only.
- Each "guard" names its test or says "none yet → Pn".
- **Check:** every invariant has a guard line; the "none yet" ones are listed as tasks below.

### 0.6 Branch protection (after 0.1–0.5 are merged)
- Via `gh api`: PR required (0 approvals — Jamie is the only human), no force-push, no deletion, **admin bypass
  OFF** (`enforce_admins: true`; Jamie can untick in an emergency). Required status check added in P1 (can't
  require a check that has never run).
- **Check:** `git push origin HEAD:main` from a test branch is rejected; the protection API shows the settings.

### 0.7 Rollback runbook + rehearsal
- `docs/RUNBOOK-rollback.md`: list versions (`cf workers versions list` or dashboard), roll back = deploy an older
  version at 100%; how to roll forward again; reminder that the DB is NOT rolled back.
- Rehearse once on a harmless change (e.g. a comment-only deploy): roll back, confirm the site serves the old
  version id, roll forward. Uses Jamie's interactive auth or the master token **by hand only**.
- **Check:** recorded version ids before/after + `curl` of the site at each step.

**P0 exit:** all of the above merged via the new PR path (the last one — branch protection — is the first change
that proves itself). Roughly 7 small PRs or 2–3 grouped ones (0.1 is Opti-side + a tiny repo change).

## P3a — Local stack + baseline (≈ 1–2 days; needs a WORKING `PUBQUIZ_SUPABASE_ADMIN_DB_URL`)
1. Install Supabase CLI (pinned version, apt/npm-free binary) on the Opti; `supabase init` config with `[auth]`
   anonymous sign-in ON.
2. `supabase db dump` (schema + roles, ACLs included) → review → `supabase/migrations/00000_baseline.sql`; move the
   60 old files to `supabase/migrations-archive/`. `supabase migration repair --status applied` for the baseline on
   prod — **never executed against prod**. *Risky tier: Fable release review before the repair.*
3. Parity proof: local stack from baseline vs prod — diff `pg_policies`, `information_schema.role_table_grants`,
   `pg_proc` signatures + bodies hash, `pg_extension`, plus `supabase db diff`. Expected empty; any diff is
   explained in the PR.
4. Seed script (~300 questions across roots × bands, category tree, trails) generated from prod read-only
   (`backup_reader`), committed.
5. Nightly schema+ACL dump beside the data backup (`pubquiz-db-backup.sh`) = drift detector; diff vs the previous
   night → Telegram `fyi` if changed, immediate if changed with no recorded migration.

## P1 — CI gate (≈ 1 day)
1. ESLint v9 flat config for `apps/web` (pipeline already has one — verify it runs).
2. `.github/workflows/ci.yml`, `pull_request` only, no secrets: web typecheck + lint + unit + build; pipeline
   typecheck + unit; Playwright smoke (chromium, mobile viewport) on `vite preview` with Supabase mocked at the
   network layer; DB job: `supabase start` → baseline + new migrations → seed → `rls.integration.test.ts` (unskip)
   + anon-can't-write tests.
3. One aggregate job `ci` → add as the required check in branch protection.
- **Check:** a PR with a deliberate lint error is blocked; a clean one goes green; `ci` shows as required.

## Hostname write-gate (≈ ½ day)
- Allowlist `quiz.evawin.uk` + exact `quiz.jevawin.workers.dev`; elsewhere no `signInAnonymously`, no telemetry,
  no outbox flush, visible PREVIEW badge, `noindex`. Gate in `ensureSessionId` (`lib/auth.ts`), `plays.ts`, the
  outbox. Unit tests + Playwright asserts zero write requests on a preview-like host.
- Admin JWT test: `/admin/api/*` without a valid Access JWT = 401 (Worker unit test).

## P3b — Migration path to prod (≈ ½ day)
- `supabase/migrations/<timestamp>_name.sql` only; `lint-migrations` in CI (no DROP without a marker; new table ⇒
  RLS + revoke anon/authenticated).
- `scripts/pubquiz-migrate.sh`: applies exactly the new files with `supabase db push` using
  `PUBQUIZ_SUPABASE_ADMIN_DB_URL` (decision: a DB URL, not MCP `apply_migration` — MCP names versions by timestamp
  and caused the drift; a DROP also hangs MCP from Telegram). Run only after CI green + Jamie's "ship", BEFORE the
  merge that uses it. Shows the plan, then applies; records history so `supabase migration list` matches.

## P4 — Core e2e (≈ 1 day)
4–5 flows on the local stack: solo quiz to the end (count, no duplicates), h2h pairing (same category + band per
round) + end screen, refresh mid-quiz restores, feedback write attempted only on the allowlisted host (mock), a
pool-warning case. axe on Setup/Play/End.

## P5 — Monitoring (≈ ½ day)
- `check_pubquiz_site` in the healthcheck: daily headless prod smoke (start a quiz, see a question) with telemetry
  blocked at the network layer; `DRY_RUN` fake knob; verified positively.
- Dependabot weekly, grouped, target `main`.

## Wall clock
P0 ½ day · P3a 1–2 days · P1 1 day · gate ½ · P3b ½ · P4 1 · P5 ½ ≈ **5–6 working days**, each phase shippable alone.

## Open for review
1. Deploy copy as a separate clone vs a worktree with the dev checkout moved off `main` — clone chosen; agree?
2. Deploy-sync on cron (hourly safety net) vs only on merge — both chosen; any risk of syncing mid-night beyond
   the lock check?
3. Branch protection with 0 required approvals: the gate is CI + Jamie's "ship" in chat, not a GitHub approval.
   Acceptable, given only Claude and Jamie push?

---

## v2 — after fresh-Opus plan review (2026-12-21). OVERRIDES the tasks above where they conflict.

**Blockers accepted (verified):**
1. **Deploy-sync HOLDS the locks, not just checks them.** `flock -n` on BOTH `pubquiz.lock` (night + taxonomy,
   `pubquiz-night.sh:20`, `pubquiz-taxonomy.sh:57`) and `pubquiz-admin.lock` (5-min tick,
   `pubquiz-admin-tick.sh:15`) for the whole fetch → pull → install; skip if either is busy, or a `pq-tag-facts`
   unit is active. Give `pubquiz-scores.sh` (03:15) and `pubquiz-tag-facts.sh` the shared lock too (both have none).
   Cron sync at :50 moves off the tick grid's neighbours or simply relies on the lock (tick skips cleanly).
2. **A failed sync must not break prod and must not be silent.** Install into a fresh release dir and swap a
   `current` symlink (`~/deploy/pub-quiz/releases/<sha>` + `current` → PQ_ROOT = `current/pipeline`); a failed
   `npm ci` leaves the old release live. Any failure/refusal = immediate `tg-send`. New healthcheck
   `check_pubquiz_deploy`: deployed SHA == `origin/main` within 3 h. This also gives **pipeline rollback**:
   point `current` at the previous release + a `pin` file the sync respects (runbook 0.7 covers it).

**Should-fix accepted:**
- Cutover order: clone + install + verify FIRST, repoint `pubquiz-lib.sh:6` last, at a quiet time (not 00:40–06:40,
  not Thu 23:00 / Fri taxonomy).
- Real proof: every wrapper logs `PQ_ROOT` + `git rev-parse --short HEAD`; check = move `~/developer/pub-quiz`
  aside for one admin tick and see it still succeed from the deploy release.
- Deploy-sync runs `test-pubquiz-night.sh`'s `PQ_PRESERVE` coverage test after each pull; fail = alert, don't swap.
  Repoint `test-pubquiz-taxonomy.sh:111` (stale `pub-quiz-stage2` path).
- `pubquiz-tag-facts.sh` runs from the deploy release by default; a dev-checkout run needs explicit
  `PQ_ROOT=…` and Jamie's OK for that run (documented in host CLAUDE.md).
- **Write-gate moves up to straight after P0** (before P3a): previews currently call `signInAnonymously`
  (`apps/web/src/lib/auth.ts:10`) and write prod telemetry, and P0 makes previews routine.
- 0.6 test push = a doc-only commit (if protection is wrong it ships, harmlessly). Require the `ci` check with
  "up to date" in P1. Rule in CLAUDE.md: Claude never changes branch protection (gh here has repo admin); weekly
  check that the protection settings are unchanged.
- P3b: expect `db push` to object to the ~60 remote-only old versions → plan `migration repair --status reverted`
  for them (risky tier), rehearsed on the local stack first. *Unverified against the CLI — verify in P3a.*
- P5 smoke on prod blocks the auth endpoint too (else one anonymous user per day).

**Nice-to-have taken:** name the existing `apps/web/worker/__tests__/auth.test.ts` as the admin-JWT guard + one live
`curl` of a preview's `/admin/api/tree` expecting 401; edit the existing `supabase/config.toml` (no `init`); Supabase
CLI is NOT installed (old arm64 path in host docs is Pi-era); commit our own copy of the hook (it's a reminder,
`--no-verify` bypasses it); add a PR template (tier, invariants touched, evidence, preview URL, rollback).

**Open questions — answered:** clone (with releases/symlink) ✔; cron + on-merge sync ✔ with the lock fixes;
0 approvals ✔ (gate = CI + Jamie's "ship").

**Revised P0 wall clock:** ~1 day (deploy releases + alerts add ~½ day). Revised order: P0 → write-gate → P3a →
P1 → P3b → P4 → P5.
