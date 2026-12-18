-- Dedup step 4a (2026-12-18, Jamie chose "hide all 12,118"): apply / revert cleanup proposals in CHUNKS
-- (bulk work never goes through one big MCP call — see the 2026-12-18 hung-turn incident).
-- apply:  published -> parked, parked_reason 'duplicate fact of <keeper>: <fact>', applied_at = now().
--         Only rows still published AND whose keeper is still published.
-- revert: parked-by-dedup -> published again (parked_reason cleared), reverted_at = now(), applied_at cleared.
-- Both return the number of questions changed in this chunk; call repeatedly until 0.
create or replace function public.apply_dedup_proposals(p_limit int default 2000)
returns int language plpgsql security invoker set search_path = public set statement_timeout = '60s' as $$
declare n int;
begin
  with pick as (
    select d.question_id, d.keeper_id, d.fact_key from dedup_proposals d
    join questions q on q.id = d.question_id and q.status = 'published'
    join questions k on k.id = d.keeper_id and k.status = 'published'
    where d.applied_at is null
    order by d.question_id limit least(greatest(p_limit, 1), 5000)
  ), upd as (
    update questions q set status = 'parked',
           parked_reason = left('duplicate fact of ' || p.keeper_id || ': ' || p.fact_key, 300)
    from pick p where q.id = p.question_id returning q.id
  )
  update dedup_proposals d set applied_at = now(), reverted_at = null from upd where d.question_id = upd.id;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.revert_dedup_proposals(p_limit int default 2000)
returns int language plpgsql security invoker set search_path = public set statement_timeout = '60s' as $$
declare n int;
begin
  with pick as (
    select d.question_id from dedup_proposals d
    join questions q on q.id = d.question_id and q.status = 'parked' and q.parked_reason like 'duplicate fact of %'
    where d.applied_at is not null
    order by d.question_id limit least(greatest(p_limit, 1), 5000)
  ), upd as (
    update questions q set status = 'published', parked_reason = null from pick p where q.id = p.question_id returning q.id
  )
  update dedup_proposals d set applied_at = null, reverted_at = now() from upd where d.question_id = upd.id;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.apply_dedup_proposals(int) from public, anon, authenticated;
revoke all on function public.revert_dedup_proposals(int) from public, anon, authenticated;
grant execute on function public.apply_dedup_proposals(int) to service_role;
grant execute on function public.revert_dedup_proposals(int) to service_role;
