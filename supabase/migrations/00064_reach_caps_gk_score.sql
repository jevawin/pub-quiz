-- Reach caps the general-knowledge score (2026-12-25, spec docs/specs/2026-12-24-reach-and-mixed-curve.md Part B).
-- Needs 00063 (questions.reach). Bodies are 00062's VERBATIM except the two `scored` CTEs: when the score row is the
-- general-knowledge row,
--   * reach NULL  -> GK score unchanged (questions not yet scored behave exactly as under 00062);
--   * reach < 25  -> the GK row is ignored, i.e. the 00062 "no GK row" case: out of All quizzes, and a pill that
--                    would have fallen back to GK falls back to its lowest subtree score instead;
--   * reach < 50  -> GK score capped at 33: at most Hard (Hard = 0-33.99; lower score = harder). Written as
--                    `score > 33 THEN 33`, not least(), so a NULL score stays NULL (least(NULL,33) = 33).
--   * else        -> GK score.
-- A pill's own row (and any subtree row) is never touched, so a niche sub-pill still serves its questions at their
-- own score. seen_facts / one_per_fact are verbatim (INVARIANTS #1). Signatures, return types, security definer and
-- search_path unchanged; grants re-stated below. Known mismatch: counts_by_root_category / category_children ignore
-- reach (they already ignore bands). Thresholds live here: retune = a new migration.
set lock_timeout = '5s';

-- Down: re-run the two function bodies from 00062_difficulty_uses_gk_score.sql (instant; reach data stays).

create or replace function public.count_available_questions(p_score_min numeric, p_score_max numeric, p_category_slugs text[], p_exclude_ids uuid[])
 returns integer language sql stable security definer set search_path to 'public'
as $function$
  WITH RECURSIVE
  all_mode AS (
    SELECT (p_category_slugs IS NULL OR array_length(p_category_slugs, 1) IS NULL OR 'general' = ANY(p_category_slugs)) AS v
  ),
  gk AS (SELECT id FROM categories WHERE slug = 'general-knowledge'),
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
  in_scope AS (
    SELECT DISTINCT e.question_id FROM effective e
    WHERE (SELECT v FROM all_mode) OR e.category_id IN (SELECT id FROM cat_tree)
  ),
  scored AS (
    SELECT DISTINCT ON (e.question_id) e.question_id,
           CASE WHEN e.category_id = (SELECT id FROM gk) AND rq.reach < 50 AND e.score > 33 THEN 33 ELSE e.score END AS score
    FROM effective e
    JOIN in_scope s ON s.question_id = e.question_id
    JOIN questions rq ON rq.id = e.question_id
    WHERE CASE WHEN (SELECT v FROM all_mode) THEN e.category_id = (SELECT id FROM gk)
               ELSE e.category_id IN (SELECT id FROM cat_tree) OR e.category_id = (SELECT id FROM gk) END
      -- reach < 25: the GK row does not exist for this question (00062's "no GK row" meaning)
      AND NOT (e.category_id = (SELECT id FROM gk) AND rq.reach IS NOT NULL AND rq.reach < 25)
    ORDER BY e.question_id,
             (e.category_id IN (SELECT id FROM chosen_cat_ids)) DESC,
             (e.category_id = (SELECT id FROM gk)) DESC,
             e.score ASC
  ),
  seen_facts AS (
    SELECT coalesce(m.canonical_key, q.fact_key) AS k
    FROM questions q LEFT JOIN fact_key_merges m ON m.fact_key = q.fact_key
    WHERE q.id = ANY(coalesce(p_exclude_ids, '{}'::uuid[])) AND q.fact_key IS NOT NULL
  ),
  cand AS (
    SELECT q.id, coalesce(m.canonical_key, q.fact_key) AS fk
    FROM questions q
    JOIN scored p ON p.question_id = q.id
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
  all_mode AS (SELECT (p_category_slug IS NULL OR p_category_slug = 'general') AS v),
  gk AS (SELECT id FROM categories WHERE slug = 'general-knowledge'),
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
  -- Display row: unchanged from 00054 (decides category_slug shown / alternated by the app).
  preferred AS (
    SELECT DISTINCT ON (e.question_id) e.question_id, e.category_id
    FROM effective e
    WHERE (SELECT v FROM all_mode) OR e.category_id IN (SELECT id FROM cat_tree)
    ORDER BY e.question_id, (e.category_id = (SELECT id FROM chosen_cat)) DESC NULLS LAST, e.category_id
  ),
  -- Score row: decides the difficulty band (see header).
  scored AS (
    SELECT DISTINCT ON (e.question_id) e.question_id,
           CASE WHEN e.category_id = (SELECT id FROM gk) AND rq.reach < 50 AND e.score > 33 THEN 33 ELSE e.score END AS score
    FROM effective e
    JOIN preferred pr ON pr.question_id = e.question_id
    JOIN questions rq ON rq.id = e.question_id
    WHERE CASE WHEN (SELECT v FROM all_mode) THEN e.category_id = (SELECT id FROM gk)
               ELSE e.category_id IN (SELECT id FROM cat_tree) OR e.category_id = (SELECT id FROM gk) END
      -- reach < 25: the GK row does not exist for this question (00062's "no GK row" meaning)
      AND NOT (e.category_id = (SELECT id FROM gk) AND rq.reach IS NOT NULL AND rq.reach < 25)
    ORDER BY e.question_id,
             (e.category_id = (SELECT id FROM chosen_cat)) DESC NULLS LAST,
             (e.category_id = (SELECT id FROM gk)) DESC,
             e.score ASC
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
    JOIN scored s ON s.question_id = q.id
    JOIN ancestry a ON a.cat_id = p.category_id
    LEFT JOIN fact_key_merges m ON m.fact_key = q.fact_key
    WHERE q.status = 'published'
      AND s.score BETWEEN p_score_min AND p_score_max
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

grant execute on function public.count_available_questions(numeric, numeric, text[], uuid[]) to anon, authenticated, service_role;
grant execute on function public.random_published_questions_excluding(numeric, numeric, text, integer, uuid[]) to anon, authenticated, service_role;
