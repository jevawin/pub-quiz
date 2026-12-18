-- 2026-12-18 (Jamie, task 3): category suggestions get a "dealt with" marker like question_feedback has,
-- so a reviewed suggestion never comes back. Players still only INSERT (00045 grants unchanged).
alter table public.question_recategorisations add column if not exists resolved_at timestamptz;
alter table public.question_recategorisations add column if not exists resolved_note text;
