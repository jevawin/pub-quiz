-- Three-source fact-check (dedup plan step 3, 2026-12-18): per-source verdicts for each checked question —
-- {version, pass, failed_at, own:{ok,score,reason}, wikipedia:{ok,score,reason,refs[]}, web:{ok,score,reason,refs[url]}}.
-- NULL = not checked by the three-source gate (legacy single-source check, or not yet re-checked).
-- Additive. Rollback: drop the column.
alter table public.questions add column if not exists fact_check_sources jsonb;
