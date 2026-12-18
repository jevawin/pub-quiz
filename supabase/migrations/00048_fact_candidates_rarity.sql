-- Dedup step 2 fix (2026-12-18): rank fact_candidates by the RAREST shared entity after overlap, so a common entity
-- ("six", "united kingdom") cannot crowd a specific match ("hexagon") out of the candidate limit.
create or replace function public.fact_candidates(p_entities text[], p_exclude uuid[] default '{}', p_limit int default 30)
returns table(fact_key text, n bigint, overlap int, example_id uuid, example_text text, example_answer text)
language sql stable security invoker set search_path = public as $$
  with hits as (
    select q.id, q.fact_key, q.fact_entities, q.question_text, q.correct_answer,
           cardinality(array(select unnest(q.fact_entities) intersect select unnest(p_entities))) as ov
    from questions q
    where q.fact_entities && p_entities
      and q.status in ('published', 'pending', 'parked')
      and q.fact_key is not null
      and not (q.id = any(coalesce(p_exclude, '{}')))
  ),
  freq as (
    select e, count(*) as c from hits, unnest(hits.fact_entities) as e where e = any(p_entities) group by e
  ),
  scored as (
    select h.*, (select min(f.c) from freq f where f.e = any(h.fact_entities)) as rarity from hits h
  )
  select s.fact_key, count(*) as n, max(s.ov)::int as overlap,
         (array_agg(s.id order by s.id))[1],
         (array_agg(s.question_text order by s.id))[1],
         (array_agg(s.correct_answer order by s.id))[1]
  from scored s
  group by s.fact_key
  order by max(s.ov) desc, min(s.rarity) asc, count(*) desc, s.fact_key
  limit least(greatest(p_limit, 1), 100);
$$;
revoke all on function public.fact_candidates(text[], uuid[], int) from public, anon, authenticated;
grant execute on function public.fact_candidates(text[], uuid[], int) to service_role;
