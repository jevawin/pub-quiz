-- 2026-12-19 (Jamie feedback): in "All" quizzes the header could show "General Knowledge" because the quiz RPC's
-- preferred row for 'general' is arbitrary (7 of 10 category suggestions that day were questions already filed
-- correctly). question_breadcrumbs = question_trails (00060) + scope 'general' = every root except general-knowledge,
-- + the trail's root slug for the icon. NEW NAME instead of drop+replace: a DROP via MCP needs a confirmation
-- Telegram can't show (hung 2026-12-19), and the live app still calls question_trails until this deploys.
create or replace function public.question_breadcrumbs(p_ids uuid[], p_scopes text[])
returns table (question_id uuid, trail text[], root_slug text)
language sql stable security definer set search_path to 'public'
as $function$
  with recursive
  req as (
    select i.id, i.scope from unnest(p_ids, p_scopes) as i(id, scope)
  ),
  scope_tree as (
    select r.id as qid, c.id as cat_id from req r join categories c
      on c.slug = r.scope or (r.scope = 'general' and c.parent_id is null and c.slug <> 'general-knowledge')
    union all
    select st.qid, c.id from categories c join scope_tree st on c.parent_id = st.cat_id
  ),
  up as (
    select st.qid, qc.category_id as leaf, c.id, c.name, c.slug, c.parent_id, 0 as lvl
    from scope_tree st
    join question_categories qc on qc.question_id = st.qid and qc.category_id = st.cat_id
    join questions q on q.id = st.qid and q.status = 'published'
    join categories c on c.id = qc.category_id and c.hidden_at is null
    union all
    select u.qid, u.leaf, p.id, p.name, p.slug, p.parent_id, u.lvl + 1 from categories p join up u on p.id = u.parent_id
  ),
  trails as (
    select qid, leaf, array_agg(name order by lvl desc) as names, (array_agg(slug order by lvl desc))[1] as root, max(lvl) as depth
    from up group by qid, leaf
  )
  select distinct on (qid) qid, names, root from trails order by qid, depth desc, names;
$function$;

revoke all on function public.question_breadcrumbs(uuid[], text[]) from public;
grant execute on function public.question_breadcrumbs(uuid[], text[]) to anon, authenticated;
