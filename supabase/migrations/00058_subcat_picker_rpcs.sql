-- 2026-12-18 (Jamie, phase 999.24): sub-category quizzes. Read-only helpers for the drill-down picker.
-- No new tables; published questions only. The quiz RPCs (00054) already accept any slug and walk its subtree.

-- Direct children of a category with their published-question counts (whole subtree, distinct questions).
-- has_children = at least one grandchild with >= 10 published questions (the picker hides smaller ones).
create or replace function public.category_children(p_parent_slug text)
returns table (slug text, name text, question_count integer, has_children boolean)
language sql stable security definer set search_path to 'public'
as $function$
  with recursive
  kids as (
    select c.id, c.slug, c.name from categories c
    join categories p on p.id = c.parent_id
    where p.slug = p_parent_slug
  ),
  sub as (                         -- every descendant (incl. self) of each kid and of each grandchild
    select b.anc, b.id from (
      select k.id as anc, k.id from kids k
      union all
      select g.id, g.id from categories g join kids k on g.parent_id = k.id
    ) b
    union all
    select s.anc, c.id from categories c join sub s on c.parent_id = s.id
  ),
  counts as (
    select s.anc, count(distinct qc.question_id)::int as n
    from sub s
    join question_categories qc on qc.category_id = s.id
    join questions q on q.id = qc.question_id and q.status = 'published'
    group by s.anc
  )
  select k.slug, k.name, coalesce(ck.n, 0),
         exists (select 1 from categories g join counts cg on cg.anc = g.id
                 where g.parent_id = k.id and cg.n >= 10)
  from kids k left join counts ck on ck.anc = k.id
  order by k.name;
$function$;

-- Ancestors of a category, root first, ending with the category itself. Empty if the slug is unknown.
create or replace function public.category_trail(p_slug text)
returns table (depth integer, slug text, name text, parent_slug text)
language sql stable security definer set search_path to 'public'
as $function$
  with recursive up as (
    select c.id, c.slug, c.name, c.parent_id, 0 as lvl from categories c where c.slug = p_slug
    union all
    select p.id, p.slug, p.name, p.parent_id, u.lvl + 1 from categories p join up u on p.id = u.parent_id
  )
  select (max(lvl) over () - lvl)::int, u.slug, u.name, (select slug from categories where id = u.parent_id)
  from up u order by 1;
$function$;

-- How many of the given (device-local "seen") question ids sit in a category's subtree.
-- p_slug null or 'general' = all of them that are published.
create or replace function public.count_seen_in_category(p_slug text, p_ids uuid[])
returns integer
language sql stable security definer set search_path to 'public'
as $function$
  with recursive t as (
    select c.id from categories c where c.slug = p_slug and p_slug <> 'general'
    union all
    select c.id from categories c join t on c.parent_id = t.id
  )
  select count(distinct q.id)::int
  from questions q
  where q.status = 'published'
    and q.id = any(coalesce(p_ids, '{}'::uuid[]))
    and (p_slug is null or p_slug = 'general'
         or exists (select 1 from question_categories qc where qc.question_id = q.id and qc.category_id in (select id from t)));
$function$;

revoke all on function public.category_children(text), public.category_trail(text),
  public.count_seen_in_category(text, uuid[]) from public;
grant execute on function public.category_children(text), public.category_trail(text),
  public.count_seen_in_category(text, uuid[]) to anon, authenticated;
