-- 2026-12-18 (Jamie, 999.24): breadcrumb on the Play screen ("Science & Maths › Chemistry › …").
-- For each question, its DEEPEST category inside the given scope subtree (scope = the slug the player
-- chose, or the question's root), returned as the names from root to that category. Published only.
create or replace function public.question_trails(p_ids uuid[], p_scopes text[])
returns table (question_id uuid, trail text[])
language sql stable security definer set search_path to 'public'
as $function$
  with recursive
  req as (
    select i.id, i.scope from unnest(p_ids, p_scopes) as i(id, scope)
  ),
  scope_tree as (                    -- every category under each requested scope
    select r.id as qid, c.id as cat_id from req r join categories c on c.slug = r.scope
    union all
    select st.qid, c.id from categories c join scope_tree st on c.parent_id = st.cat_id
  ),
  up as (                            -- ancestors of every category the question is tagged with in scope
    select st.qid, qc.category_id as leaf, c.id, c.name, c.parent_id, 0 as lvl
    from scope_tree st
    join question_categories qc on qc.question_id = st.qid and qc.category_id = st.cat_id
    join questions q on q.id = st.qid and q.status = 'published'
    join categories c on c.id = qc.category_id and c.hidden_at is null
    union all
    select u.qid, u.leaf, p.id, p.name, p.parent_id, u.lvl + 1 from categories p join up u on p.id = u.parent_id
  ),
  trails as (
    select qid, leaf, array_agg(name order by lvl desc) as names, max(lvl) as depth
    from up group by qid, leaf
  )
  select distinct on (qid) qid, names from trails order by qid, depth desc, names;
$function$;

revoke all on function public.question_trails(uuid[], text[]) from public;
grant execute on function public.question_trails(uuid[], text[]) to anon, authenticated;
