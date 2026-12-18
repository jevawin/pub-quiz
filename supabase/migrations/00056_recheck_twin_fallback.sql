-- Re-check twin fallback (2026-12-18, Jamie). "Twins" = questions on the same TARGET (the fact a question tests;
-- column fact_key) that dedup step 4a parked behind a keeper. When the bank re-check parks a KEEPER, the job
-- re-checks its twins in turn and promotes the first that passes, so the target stays in the quiz.
--   recheck_twins(keeper)          parked twins of that keeper, best first (fewest open feedback, most plays)
--   promote_twin(old_keeper, twin, result)  twin -> published + becomes keeper of the rest of its group (atomic)
--   fail_twin(twin, result, reason)         twin stays parked; reason becomes 'recheck failed ...' so the dedup
--                                           revert won't republish a twin known to be wrong
create or replace function public.recheck_twins(p_keeper uuid, p_limit int default 3)
returns table(id uuid, question_text text, correct_answer text, distractors jsonb, fact_entities text[])
language sql stable security invoker set search_path = public set statement_timeout = '30s' as $$
  with fb as (select question_id, count(*) c from question_feedback where resolved_at is null group by 1),
  pl as (select question_id, count(*) c from question_plays group by 1)
  select q.id, q.question_text, q.correct_answer, q.distractors, q.fact_entities
  from dedup_proposals d
  join questions q on q.id = d.question_id
  left join fb on fb.question_id = q.id left join pl on pl.question_id = q.id
  where d.keeper_id = p_keeper and d.applied_at is not null
    and q.status = 'parked' and q.parked_reason like 'duplicate fact of %'
  order by coalesce(fb.c, 0), coalesce(pl.c, 0) desc, q.id
  limit least(greatest(p_limit, 1), 10);
$$;

create or replace function public.promote_twin(p_old_keeper uuid, p_twin uuid, p_result jsonb)
returns boolean language plpgsql security invoker set search_path = public set statement_timeout = '30s' as $$
declare n int;
begin
  update questions set status = 'published', parked_reason = null, rechecked_at = now(), recheck_result = p_result
   where id = p_twin and status = 'parked' and parked_reason like 'duplicate fact of %';
  get diagnostics n = row_count;
  if n = 0 then return false; end if;
  -- the twin is no longer a parked duplicate
  update dedup_proposals set applied_at = null, reverted_at = now() where question_id = p_twin;
  -- the rest of the group now points at the new keeper (parked_reason text follows, so the reason stays true)
  update dedup_proposals set keeper_id = p_twin where keeper_id = p_old_keeper and question_id <> p_twin;
  update questions q set parked_reason = left('duplicate fact of ' || p_twin || ': ' || d.fact_key, 300)
    from dedup_proposals d
   where d.question_id = q.id and d.keeper_id = p_twin and d.applied_at is not null
     and q.status = 'parked' and q.parked_reason like 'duplicate fact of %';
  return true;
end $$;

create or replace function public.fail_twin(p_twin uuid, p_result jsonb, p_reason text)
returns boolean language plpgsql security invoker set search_path = public set statement_timeout = '30s' as $$
declare n int;
begin
  update questions set parked_reason = left(p_reason, 300), rechecked_at = now(), recheck_result = p_result
   where id = p_twin and status = 'parked' and parked_reason like 'duplicate fact of %';
  get diagnostics n = row_count;
  if n > 0 then update dedup_proposals set applied_at = null, reverted_at = now() where question_id = p_twin; end if;
  return n > 0;
end $$;

revoke all on function public.recheck_twins(uuid, int) from public, anon, authenticated;
revoke all on function public.promote_twin(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.fail_twin(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.recheck_twins(uuid, int) to service_role;
grant execute on function public.promote_twin(uuid, uuid, jsonb) to service_role;
grant execute on function public.fail_twin(uuid, jsonb, text) to service_role;
