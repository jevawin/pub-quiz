-- One-fact-per-question dedup, step 2 (2026-12-18): read-only helpers for the pipeline's dedup gate.
-- Service role only (pipeline). Postgres grants EXECUTE on new functions to PUBLIC by default, so revoke it.

-- Distinct facts in the bank that share at least one entity with a new question, best overlap first.
-- One row per fact_key with how many live questions test it and one example question.
create or replace function public.fact_candidates(p_entities text[], p_exclude uuid[] default '{}', p_limit int default 30)
returns table(fact_key text, n bigint, overlap int, example_id uuid, example_text text, example_answer text)
language sql stable security invoker set search_path = public as $$
  with hits as (
    select q.id, q.fact_key, q.question_text, q.correct_answer,
           cardinality(array(select unnest(q.fact_entities) intersect select unnest(p_entities))) as ov
    from questions q
    where q.fact_entities && p_entities
      and q.status in ('published', 'pending', 'parked')
      and q.fact_key is not null
      and not (q.id = any(coalesce(p_exclude, '{}')))
  )
  select h.fact_key, count(*) as n, max(h.ov)::int as overlap,
         (array_agg(h.id order by h.id))[1],
         (array_agg(h.question_text order by h.id))[1],
         (array_agg(h.correct_answer order by h.id))[1]
  from hits h
  group by h.fact_key
  order by max(h.ov) desc, count(*) desc, h.fact_key
  limit least(greatest(p_limit, 1), 100);
$$;

-- The facts a category already covers most, for the question writer's "do not repeat" list.
create or replace function public.category_top_facts(p_category uuid, p_limit int default 60)
returns table(fact_key text, n bigint)
language sql stable security invoker set search_path = public as $$
  select q.fact_key, count(*) as n
  from question_categories qc
  join questions q on q.id = qc.question_id
  where qc.category_id = p_category
    and q.status in ('published', 'pending')
    and q.fact_key is not null
  group by q.fact_key
  order by count(*) desc, q.fact_key
  limit least(greatest(p_limit, 1), 200);
$$;

revoke all on function public.fact_candidates(text[], uuid[], int) from public, anon, authenticated;
revoke all on function public.category_top_facts(uuid, int) from public, anon, authenticated;
grant execute on function public.fact_candidates(text[], uuid[], int) to service_role;
grant execute on function public.category_top_facts(uuid, int) to service_role;
