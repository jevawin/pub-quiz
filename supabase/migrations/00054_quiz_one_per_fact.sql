-- Dedup step 4b (2026-12-18, Jamie): the quiz guard. "Seen" is tracked by FACT, not just question id, and a single
-- fetch never returns two questions on the same fact.
--   * canonical fact of a question = coalesce(fact_key_merges.canonical_key, questions.fact_key)
--   * excluded ids (the player's seen list, kept client-side) -> their canonical facts -> every question on those
--     facts is excluded too. This is what stops a player who saw a now-parked duplicate getting its keeper.
--   * random_published_questions_excluding returns at most ONE question per canonical fact;
--     count_available_questions counts distinct facts (questions with no fact_key count individually).
-- SECURITY DEFINER is required: the seen list can name PARKED questions (invisible to anon under RLS) and
-- fact_key_merges is revoked from anon. Output is still published questions only, same columns as before.
-- Return types are unchanged (CREATE OR REPLACE keeps the anon/authenticated grants) and the app needs no change.

create or replace function public.count_available_questions(p_score_min numeric, p_score_max numeric, p_category_slugs text[], p_exclude_ids uuid[])
 returns integer language sql stable security definer set search_path to 'public'
as $function$
  WITH RECURSIVE
  cat_tree AS (
    SELECT c.id FROM categories c
    WHERE p_category_slugs IS NOT NULL AND c.slug = ANY(p_category_slugs) AND c.slug <> 'general'
    UNION ALL
    SELECT c.id FROM categories c JOIN cat_tree t ON c.parent_id = t.id
  ),
  chosen_cat_ids AS (
    SELECT id FROM categories
    WHERE p_category_slugs IS NOT NULL AND slug = ANY(p_category_slugs) AND slug <> 'general'
  ),
  effective AS (
    SELECT qc.question_id, qc.category_id,
           CASE WHEN qc.observed_n >= 30 THEN qc.observed_score ELSE qc.estimate_score END AS score
    FROM question_categories qc
  ),
  preferred AS (
    SELECT DISTINCT ON (e.question_id) e.question_id, e.score
    FROM effective e
    WHERE p_category_slugs IS NULL OR array_length(p_category_slugs, 1) IS NULL
       OR 'general' = ANY(p_category_slugs) OR e.category_id IN (SELECT id FROM cat_tree)
    ORDER BY e.question_id, (e.category_id IN (SELECT id FROM chosen_cat_ids)) DESC NULLS LAST, e.category_id
  ),
  seen_facts AS (
    SELECT coalesce(m.canonical_key, q.fact_key) AS k
    FROM questions q LEFT JOIN fact_key_merges m ON m.fact_key = q.fact_key
    WHERE q.id = ANY(coalesce(p_exclude_ids, '{}'::uuid[])) AND q.fact_key IS NOT NULL
  ),
  cand AS (
    SELECT q.id, coalesce(m.canonical_key, q.fact_key) AS fk
    FROM questions q
    JOIN preferred p ON p.question_id = q.id
    LEFT JOIN fact_key_merges m ON m.fact_key = q.fact_key
    WHERE q.status = 'published'
      AND p.score BETWEEN p_score_min AND p_score_max
      AND NOT (q.id = ANY(coalesce(p_exclude_ids, '{}'::uuid[])))
  )
  SELECT COUNT(DISTINCT coalesce(fk, id::text))::INT
  FROM cand
  WHERE fk IS NULL OR fk NOT IN (SELECT k FROM seen_facts);
$function$;

create or replace function public.random_published_questions_excluding(p_score_min numeric, p_score_max numeric, p_category_slug text, p_limit integer, p_exclude_ids uuid[])
 returns table(id uuid, question_text text, correct_answer text, distractors jsonb, explanation text, category_id uuid, category_slug text, fun_fact text)
 language sql stable security definer set search_path to 'public'
as $function$
  WITH RECURSIVE
  cat_tree AS (
    SELECT c.id FROM categories c
    WHERE p_category_slug IS NOT NULL AND p_category_slug <> 'general' AND c.slug = p_category_slug
    UNION ALL
    SELECT c.id FROM categories c JOIN cat_tree t ON c.parent_id = t.id
  ),
  ancestry AS (
    SELECT c.id AS cat_id, c.id AS root_id, c.slug AS root_slug FROM categories c WHERE c.parent_id IS NULL
    UNION ALL
    SELECT c.id AS cat_id, a.root_id, a.root_slug FROM categories c JOIN ancestry a ON a.cat_id = c.parent_id
  ),
  chosen_cat AS (
    SELECT id FROM categories
    WHERE p_category_slug IS NOT NULL AND p_category_slug <> 'general' AND slug = p_category_slug
  ),
  effective AS (
    SELECT qc.question_id, qc.category_id,
           CASE WHEN qc.observed_n >= 30 THEN qc.observed_score ELSE qc.estimate_score END AS score
    FROM question_categories qc
  ),
  preferred AS (
    SELECT DISTINCT ON (e.question_id) e.question_id, e.category_id, e.score
    FROM effective e
    WHERE p_category_slug IS NULL OR p_category_slug = 'general' OR e.category_id IN (SELECT id FROM cat_tree)
    ORDER BY e.question_id, (e.category_id = (SELECT id FROM chosen_cat)) DESC NULLS LAST, e.category_id
  ),
  seen_facts AS (
    SELECT coalesce(m.canonical_key, q.fact_key) AS k
    FROM questions q LEFT JOIN fact_key_merges m ON m.fact_key = q.fact_key
    WHERE q.id = ANY(coalesce(p_exclude_ids, '{}'::uuid[])) AND q.fact_key IS NOT NULL
  ),
  matches AS (
    SELECT q.id, q.question_text, q.correct_answer, q.distractors, q.explanation, q.fun_fact,
           p.category_id, a.root_slug, coalesce(m.canonical_key, q.fact_key) AS fk
    FROM questions q
    JOIN preferred p ON p.question_id = q.id
    JOIN ancestry a ON a.cat_id = p.category_id
    LEFT JOIN fact_key_merges m ON m.fact_key = q.fact_key
    WHERE q.status = 'published'
      AND p.score BETWEEN p_score_min AND p_score_max
      AND NOT (q.id = ANY(coalesce(p_exclude_ids, '{}'::uuid[])))
  ),
  one_per_fact AS (
    SELECT DISTINCT ON (coalesce(x.fk, x.id::text)) x.*
    FROM matches x
    WHERE x.fk IS NULL OR x.fk NOT IN (SELECT k FROM seen_facts)
    ORDER BY coalesce(x.fk, x.id::text), random()
  )
  SELECT o.id, o.question_text, o.correct_answer, o.distractors, o.explanation, o.category_id,
         o.root_slug AS category_slug, o.fun_fact
  FROM one_per_fact o
  ORDER BY random()
  LIMIT p_limit;
$function$;
