# Invariants — what must never break (2026-12-22, dev-rigour P0.5)

Each entry says **what** must hold, **why** it matters, the **guard** that catches a break (a test, a check, or
"none yet → phase"), and **how it fails**, which is usually silently. A PR that touches one of these is *Risky* tier
(see `CLAUDE.md`). Name the invariants it touches in the PR template.

## 1. A device never sees the same question twice (until it has seen the pool)
- **What:** the seen-history in `localStorage` (`pq_seen_questions`, `apps/web/src/lib/seen-store.ts`) is passed as the
  exclude list to the quiz RPCs. The RPCs treat "seen" by TARGET (migration 00054): one seen id excludes all its twins.
- **Why:** repeats are the #1 thing that makes the quiz feel broken.
- **Guard:** `seen-store.test.ts` (records + excludes, survives a failing `setItem`), `questions.test.ts`
  (short pool, no fallback fetch with an empty exclude list). DB-backed no-duplicates e2e: **none yet → P4**.
- **Fails:** silently. The quiz still loads, it just repeats.

## 2. The public (anon) key can only read published content and insert telemetry
- **What:** migration 00045. anon/authenticated can SELECT `categories`, `questions`, `question_categories` and
  `category_visibility` (security_invoker). They can only INSERT into `question_plays`, `question_feedback`,
  `question_recategorisations` and `quiz_sessions`. Every internal table (staging, admin_*, sweep_*, pipeline_runs,
  sources, …) has no grants. **Every new table gets RLS plus `revoke all … from anon, authenticated`** unless the site
  needs it, because Supabase's default grants give anon everything. Public RPCs that must see parked rows are SECURITY
  DEFINER on purpose (00054).
- **Why:** the anon key ships in the public JS bundle, so anyone can call PostgREST with it.
- **Guard:** `apps/web/src/lib/rls.integration.test.ts` (skipped without env → **runs in CI from P1** on the local
  stack), plus Supabase advisors (`get_advisors security`) by hand after any migration. Lint "new table ⇒ RLS + revoke":
  **none yet → P3b**.
- **Fails:** silently. Data stays readable or writable by the world.

## 3. Two separate `sb_secret_` keys
- **What:** the Worker's admin key (`SUPABASE_ADMIN_KEY`, a Cloudflare secret) and the pipeline's key
  (`PUBQUIZ_SUPABASE_SERVICE_ROLE_KEY` on the Opti, key name `quiz-pipeline`) are different keys. They are rotated
  separately (`scripts/set-quiz-admin-key.sh`, `scripts/set-pubquiz-pipeline-key.sh` on the Opti).
- **Why:** a shared key deleted on 2026-11-11 broke the admin page and the pipeline at once.
- **Guard:** none automated (keys are not readable from here). Process rule only.
- **Fails:** loudly, but both at once.

## 4. Telemetry is clean: only real players on the production site write it
- **What:** plays, feedback, recategorisations and sessions come only from `quiz.evawin.uk` and
  `quiz.jevawin.workers.dev`. Previews, localhost, smoke tests and e2e write nothing.
- **Why:** observed difficulty scores (`refresh:observed-scores`) and the pipeline's balancing read this data. Fake
  plays skew difficulty for everyone.
- **Guard:** the hostname write-gate `apps/web/src/lib/writeGate.ts` (2026-12-23): exact, case-insensitive match on
  the two hostnames, fails closed. Off production, `ensureSessionId` never calls Supabase auth (it resolves a
  placeholder id so the UI still works), every writer in `plays.ts` returns early, the outbox neither queues nor
  flushes, the client neither reads nor keeps a stored session and never refreshes a token (supabase-js refreshes an
  expired stored session on ANY request, so this matters even for reads), and the page gets a PREVIEW badge + `noindex`. Tests: `writeGate.test.ts`
  (hosts incl. preview/suffix/prefix attacks), gate-off blocks in `auth.test.ts`, `plays.test.ts`, `outbox.test.ts`,
  and Playwright `apps/web/e2e-pw/write-gate.spec.ts` (`npm run test:e2e`): plays a whole quiz with feedback,
  recategorise, rating, a leftover outbox row and an expired saved login on `localhost` and `preview.quiz.test` → zero write requests; on
  `quiz.evawin.uk` (positive control) → every kind of write is attempted. Removing the gate fails both layers
  (checked 2026-12-23). **A new write path must go through `plays.ts`/`outbox.ts` or call `writesAllowed()` itself,
  and the e2e treats any unrecognised Supabase request, or any other off-site request, as a failure.** P5's prod smoke runs ON a production
  hostname, so it must still block the auth endpoint and the telemetry calls itself, or it creates one anonymous
  user a day.
- **Fails:** silently. The scores drift.

## 5. The pipeline's Claude calls are tool-isolated
- **What:** every pipeline `claude -p` runs with `--restricted --strict-mcp-config --settings <deny-all>` (or the
  WebSearch-only settings), from a fresh empty cwd (`pipeline/src/lib/claude-cli.ts`). Question text, web pages and
  feedback are untrusted data.
- **Why:** measured on the Opti: a bare `claude -p` ran `crontab -l` unprompted, the user has passwordless sudo, and
  `--allowedTools` restricts nothing. An injected instruction would be remote code execution on the home server.
- **Guard:** `pipeline/src/lib/__tests__/claude-cli.test.ts` (argv). A live `crontab -l` probe is re-run by hand when
  the posture changes.
- **Fails:** silently, until someone abuses it.

## 6. `/admin/api/*` needs a valid Cloudflare Access JWT, on every host (previews too)
- **What:** the Worker verifies the Access JWT (`worker/auth.ts`: signature, `aud` = `POLICY_AUD`, `iss` =
  `TEAM_DOMAIN`, exp/nbf) on every `/admin/api/*` request. No valid JWT = 401. Placeholder vars = 500.
- **Why:** previews share the Worker's secrets (the admin Supabase key) but are not behind the Access app, so the
  Worker's own check is the only thing standing between a preview URL and admin writes.
- **Guard:** `apps/web/worker/__tests__/auth.test.ts` (no header, garbage, bad signature, wrong aud/iss, expired, nbf
  → 401). Live check 2026-12-22: preview `3ecde9b9-quiz…/admin/api/tree` → 401 with no JWT and with a garbage one; prod → 302 (Access). Repeat after any auth change.
- **Fails:** silently open.

## 7. Migrations are expand/contract and the DB is never rolled back by a deploy
- **What:** a migration is applied BEFORE the merge whose code uses it. Destructive steps (DROP, renames, NOT NULL on
  old data) go one release later. Every migration PR states its down path. Rolling the Worker back
  (`docs/RUNBOOK-rollback.md`) leaves the DB as it is, so the previous Worker version must still work against the
  current schema.
- **Why:** there is one prod DB shared by prod, previews and the pipeline. A schema the running code doesn't expect
  breaks all three.
- **Guard:** **none yet → P3b** (`lint-migrations` in CI, `scripts/pubquiz-migrate.sh`), plus the nightly schema-drift
  dump (**P3a**).
- **Fails:** loudly (errors), but in prod.

## 8. The pipeline runs only from a deploy release of `main`
- **What:** cron on the Opti runs `~/deploy/pub-quiz/current/pipeline` (a `git archive` of origin/main, swapped by
  `scripts/pubquiz-deploy-sync.sh`), never a dev checkout. A dev-checkout run needs an explicit `PQ_ROOT=` and Jamie's
  OK for that run.
- **Why:** before 2026-12-22 cron ran the dev checkout, so switching it to a branch would have changed what prod ran
  that night.
- **Guard:** `check_pubquiz_deploy` in the Opti healthcheck (prod ≠ main for 8 h, missing release, stale pin). Every
  wrapper logs `root=… rev=<sha>`. Proven by moving the dev checkout aside for one admin tick (2026-12-22).
- **Fails:** loudly via the healthcheck.

## Pending guards (tracked in `docs/plans/2026-12-21-dev-rigour-plan.md`)
P1: RLS integration test in CI (#2). P3a: schema-drift dump (#7). P3b: migration lint + migrate
script (#2, #7). P4: DB-backed no-duplicates e2e (#1).
