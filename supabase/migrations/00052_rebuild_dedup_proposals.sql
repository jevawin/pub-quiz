-- Dedup step 4a (2026-12-18): rebuild the UNAPPLIED cleanup proposals from fact_key + fact_key_merges.
-- Was one big ad-hoc MCP execute_sql (delete + insert over 28.7k rows); that call's response was lost and
-- hung the bot turn for 10 h. As a function it is called from a script (supabase-js rpc, own timeout) instead.
-- Never touches a question, never touches an applied proposal. Keeper per fact (canonical key) = fewest
-- unresolved feedback reports, then most plays, then earliest published.
create or replace function public.rebuild_dedup_proposals()
returns table(how text, n bigint)
language plpgsql security invoker set search_path = public set statement_timeout = '120s' as $$
begin
  delete from dedup_proposals where applied_at is null;
  with fb as (select question_id, count(*) c from question_feedback where resolved_at is null group by 1),
  pl as (select question_id, count(*) c from question_plays group by 1),
  pub as (
    select q.id, q.fact_key, coalesce(m.canonical_key, q.fact_key) ck,
           count(*) over (partition by coalesce(m.canonical_key, q.fact_key)) cs,
           row_number() over (partition by coalesce(m.canonical_key, q.fact_key)
                              order by coalesce(fb.c, 0) asc, coalesce(pl.c, 0) desc, q.published_at asc nulls last, q.id) rk
    from questions q
    left join fact_key_merges m on m.fact_key = q.fact_key
    left join fb on fb.question_id = q.id
    left join pl on pl.question_id = q.id
    where q.status = 'published' and q.fact_key is not null
      and not exists (select 1 from dedup_proposals d where d.question_id = q.id)
  )
  insert into dedup_proposals (question_id, keeper_id, fact_key, cluster_size, how)
  select p.id, k.id, p.ck, p.cs, case when p.fact_key = k.fact_key then 'exact' else 'judge' end
  from pub p join pub k on k.ck = p.ck and k.rk = 1
  where p.rk > 1;
  return query select d.how, count(*) from dedup_proposals d group by d.how order by 1;
end $$;
revoke all on function public.rebuild_dedup_proposals() from public, anon, authenticated;
grant execute on function public.rebuild_dedup_proposals() to service_role;
