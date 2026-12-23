# Pub Quiz — working rules (rewritten 2026-12-22, dev-rigour P0.4)

A web pub quiz with a large AI-generated question bank in nested categories. Players are anonymous. This file replaces
the old GSD/Expo text (that plan never shipped: there is no React Native app). `.planning/` is kept as a BACKLOG only
(`.planning/ROADMAP.md`); do not start work through GSD commands.

**Read `docs/INVARIANTS.md` before touching the DB, auth, the admin page, telemetry or the pipeline.**

## What actually runs
| Part | Where | Notes |
|---|---|---|
| Web app | `apps/web` — Vite + React + TypeScript + Tailwind | Cloudflare **Worker `quiz`** (`apps/web/wrangler.jsonc`) serves the SPA assets; `quiz.evawin.uk` (custom domain) + `quiz.jevawin.workers.dev` |
| Admin API | `apps/web/worker/` (`/admin/api/*`, run before assets) | Cloudflare Access (Jamie only) **and** the Worker verifies the Access JWT itself (`worker/auth.ts`) |
| Database | Supabase project `lgwrxaevtcxxwnnrpimm` | Migrations in `supabase/migrations/` (numbered `000NN_*.sql`, 60 of them; a squashed baseline + timestamped files arrive in P3) |
| Question pipeline | `pipeline/` (TypeScript, `tsx`) | Runs on Jamie's home server (the "Opti") from cron, through tool-isolated `claude -p` on his Claude account — **never an API key**. It runs from a deploy release of `main`, not from any dev checkout (see Shipping) |

Commands: `apps/web`: `npm run dev`, `npm run test:run`, `npm run build`, `npm run test:e2e` (Playwright, Chromium;
first time on a machine: `npx playwright install chromium`). `pipeline/`: `npm test`, `npm run lint`.
`npx tsc --noEmit` in `pipeline/` currently reports existing type errors (to be cleaned up in P1, the CI phase).

## Shipping (the only path)
1. **Never commit or push to `main`.** Work on a `dev/<topic>` branch. The pre-commit hook in `.githooks/` refuses
   commits on `main`. Run `git config core.hooksPath .githooks` once per clone. `--no-verify` exists but must not be used.
2. Push the branch and open a PR (template: tier, invariants touched, evidence, preview URL, rollback).
3. CI (from P1) must be green. Cloudflare builds a **preview** for every push (URL lookup below).
4. Jamie looks at the preview and says **"ship"**. Only then does Claude merge, squash-merging the PR.
5. Right after a merge that touches `pipeline/`, run `~/scripts/pubquiz-deploy-sync.sh` on the Opti. It also runs
   hourly at :50. It skips while a pipeline job is running, so check its log line `LIVE <sha>`.
6. `main` is branch-protected: PR required, no force-push, admins included. **After the one-time P0 setup
   (2026-12-22), Claude never changes branch protection.** Only Jamie does, in the GitHub UI, and only in an emergency.

**Risk tiers decide the gates:**
- *Trivial* (copy, CSS, docs): branch → CI → preview → ship. No reviews.
- *Normal* (features): spec → **Fable spec review** → plan → **fresh Opus plan review** → build (TDD where it fits)
  → **fresh Opus build review + `/code-review`** → preview → ship.
- *Risky* (DB/migrations, auth, anything in INVARIANTS): Normal + **Fable release review** + migration rehearsal
  evidence in the PR.

**Until CI exists (P1):** the PR's Evidence section carries the local runs instead (`npm run test:run` + `npm run
build` in `apps/web`, `npm test` in `pipeline/`).
**`pipeline/` changes have no preview:** evidence = unit tests plus, where it matters, one supervised run of the
branch (`PQ_ROOT=<branch checkout>/pipeline`, Jamie's OK for that run).
**After a sync:** its log is `~/scripts/pubquiz-deploy-sync.log`. If it logged `skipped: a pub-quiz job holds the
release`, leave it to the next hourly run. Don't force it.

**Prove it before claiming it.** Every "done" carries the command and its output (test run, curl, log line). A
reasoned "this should work" is not evidence.

## Database changes
- **Never apply SQL to prod outside the migration path.** Until P3b lands (`scripts/pubquiz-migrate.sh`), a migration
  is applied only by hand, with Jamie's explicit OK, BEFORE the merge that uses it.
- Expand/contract: add first, then switch the code, and make destructive steps (DROP, NOT NULL on old data) one
  release later. Every migration PR states its down path. **Rolling back the Worker never rolls back the DB.**
- **Order for a schema change:** Jamie OKs the migration → apply it to prod (expand only, so the current `main` keeps
  working) → the preview of the code can now be judged → "ship" → merge. Applying by hand until P3b = `psql` with
  `PUBQUIZ_SUPABASE_ADMIN_DB_URL` from the Opti's `secrets.env`, running exactly the committed `supabase/migrations/` file,
  then recording it in the PR. Don't use MCP `apply_migration` for this: it names versions by timestamp, which
  caused the drift P3 cleans up. **Rehearsal evidence**, until the local stack (P3a): the SQL plus a read-only check
  of the objects it touches. From P3a: the migration applied cleanly on `supabase start`. **PR abandoned after its
  migration was applied** = write and apply its down migration, so prod matches `main`.
- **Columns inherit table grants:** a new column on a public-read table (`questions`, `categories`, …) is readable
  by anon at once. Private data goes in a private table.
- Every new table: RLS on + `revoke all … from anon, authenticated` unless the site needs it (Supabase's default
  grants give anon everything).
- From the Telegram bot: MCP `execute_sql` only for small, non-destructive SQL. A DELETE, or a DROP in
  `apply_migration`, hangs on a confirmation prompt that Telegram can't show.

## Cloudflare
Deploys are owned by Cloudflare's Git integration (Worker `quiz`, account `jevawin`): every push to any branch builds,
and `main` goes to production. **Do NOT run `wrangler deploy` by hand.** Rollback = `docs/RUNBOOK-rollback.md`.

Preview URL for a pushed branch (wait ~30–90 s):
```bash
gh api repos/jevawin/pub-quiz/commits/<branch-name>/check-runs \
  --jq '.check_runs[] | select(.name | startswith("Workers Builds")) | .output.summary'
```
The summary contains `Preview URL: https://<8-char-version-id>-quiz.jevawin.workers.dev`. Don't guess it from the
branch name. A PR also gets a bot comment with the commit + branch preview URLs.
**Previews talk to the PROD database** (one Supabase project) but only READ it: the hostname write-gate
(`apps/web/src/lib/writeGate.ts`, INVARIANTS #4) allows writes only on `quiz.evawin.uk` and `quiz.jevawin.workers.dev`.
Anything else (previews, localhost) shows a red PREVIEW badge and gets `noindex`. Play freely on a preview.

## This repo is PUBLIC
No secrets in code, config or commit messages. Worker secrets live in the Cloudflare dashboard; server secrets live in
the Opti's `secrets.env`.

## Docs
`docs/INVARIANTS.md` (what must never break) · `docs/RUNBOOK-rollback.md` · `docs/specs/`, `docs/plans/` (design
and plans) · `pipeline/STYLE-GUIDE.md`, `CATEGORY-GUIDE.md`, `FUN-FACT-GUIDE.md` (question-writing rules).
Words: **TARGET** = what a question tests (DB `fact_key`); **FUN FACT** = the trivia shown after answering
(`fun_fact`); **TWINS** = questions with the same target.
