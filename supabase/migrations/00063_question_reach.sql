-- Reach (2026-12-25, spec docs/specs/2026-12-24-reach-and-mixed-curve.md Part B): "% of UK adults who have ever come
-- across the question's TOPIC at all" (kitsune / Japanese folklore spirits, not the specific fact). One score per
-- question, written by the pipeline's reach step (pipeline/src/agents/reach.ts); twins (same fact_key) share it.
-- Expand-only: two nullable columns, nothing reads them yet (00064 makes the quiz RPCs use reach).
-- Grants: columns inherit `questions`' table grants, so anon can SELECT them on published rows. Accepted in the spec:
-- a non-sensitive editorial score on already-public rows; INVARIANTS #2 is unchanged (anon still cannot write).
-- Down: alter table public.questions drop column reach_at, drop column reach;  (only after 00064 is reverted)

set lock_timeout = '5s';  -- never queue behind a long lock on questions (the quiz reads it constantly)

alter table public.questions
  add column if not exists reach smallint null,
  add column if not exists reach_at timestamptz null;

alter table public.questions
  drop constraint if exists questions_reach_range,
  add constraint questions_reach_range check (reach is null or (reach between 0 and 100));

comment on column public.questions.reach is
  '0-100: % of UK adults who have ever come across the question''s topic (pipeline reach step). NULL = not scored yet.';
comment on column public.questions.reach_at is 'When reach was scored.';
