-- Bank re-check (2026-12-18, Jamie: clean the existing bank before adding more). Every PUBLISHED question is re-checked
-- by its own-knowledge + non-Wikipedia web sources (three-source code, Wikipedia stage advisory only — measured 9/50
-- false "not in the extract" misses on correct questions). A fail PARKS the question (reversible), never deletes it.
alter table public.questions add column if not exists rechecked_at timestamptz;
alter table public.questions add column if not exists recheck_result jsonb;

-- Work queue: published, not yet re-checked; most exposure first (unresolved feedback, then plays), then by id.
create or replace function public.recheck_queue(p_limit int default 200)
returns table(id uuid, question_text text, correct_answer text, distractors jsonb, fact_entities text[])
language sql stable security invoker set search_path = public set statement_timeout = '60s' as $$
  with fb as (select question_id, count(*) c from question_feedback where resolved_at is null group by 1),
  pl as (select question_id, count(*) c from question_plays group by 1)
  select q.id, q.question_text, q.correct_answer, q.distractors, q.fact_entities
  from questions q left join fb on fb.question_id = q.id left join pl on pl.question_id = q.id
  where q.status = 'published' and q.rechecked_at is null
  order by coalesce(fb.c, 0) desc, coalesce(pl.c, 0) desc, q.id
  limit least(greatest(p_limit, 1), 2000);
$$;

-- Undo: parked-by-recheck -> published (parked_reason cleared; rechecked_at/recheck_result kept as evidence).
-- p_ids null = all. Returns rows changed in this chunk; call until 0.
create or replace function public.revert_recheck_parks(p_limit int default 2000, p_ids uuid[] default null)
returns int language plpgsql security invoker set search_path = public set statement_timeout = '60s' as $$
declare n int;
begin
  with pick as (
    select q.id from questions q
    where q.status = 'parked' and q.parked_reason like 'recheck failed %'
      and (p_ids is null or q.id = any(p_ids))
    order by q.id limit least(greatest(p_limit, 1), 5000)
  )
  update questions q set status = 'published', parked_reason = null from pick where q.id = pick.id;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.recheck_queue(int) from public, anon, authenticated;
revoke all on function public.revert_recheck_parks(int, uuid[]) from public, anon, authenticated;
grant execute on function public.recheck_queue(int) to service_role;
grant execute on function public.revert_recheck_parks(int, uuid[]) to service_role;
