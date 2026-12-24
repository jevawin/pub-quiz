-- Difficulty band fix (2026-12-24, Jamie): which category's score decides a question's band.
-- Before: the "preferred" row for a question was the chosen pill's row if it had one, else the row with the lowest
-- category UUID, i.e. an ARBITRARY row, usually a deep niche one with a high score. Two measured effects:
--   * "All" quizzes (p_category_slug 'general'): 7,144 of 16,253 published questions sat in a different band from
--     their general-knowledge score, nearly all EASIER (8,207 "easy" vs 4,107 GK-easy; 597 GK-hard counted easy).
--     The 1,209 questions with NO GK row (calibrator judged them too niche for a general pub) were still served.
--   * Top-level pills: 84% of question/root pairs have no row for the root, so the leaf score was used.
-- Now the SCORE comes from a separate pick, with the DISPLAY category unchanged (root of the old preferred row):
--   * 'general'  : the general-knowledge row only. No GK row = not in an "All" quiz.
--   * a pill     : the pill's own row; else the GK row (a broader audience, so it errs harder, never easier);
--                  else the LOWEST score among the pill's subtree rows.
-- count_available_questions uses the same rule, so counts match what the fetch returns.
-- Return types and signatures unchanged (CREATE OR REPLACE keeps grants); no app change.
-- Down: re-run the two function bodies from 00054_quiz_one_per_fact.sql.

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
    SELECT DISTINCT ON (e.question_id) e.question_id, e.score
    FROM effective e
    JOIN in_scope s ON s.question_id = e.question_id
    WHERE CASE WHEN (SELECT v FROM all_mode) THEN e.category_id = (SELECT id FROM gk)
               ELSE e.category_id IN (SELECT id FROM cat_tree) OR e.category_id = (SELECT id FROM gk) END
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
    SELECT DISTINCT ON (e.question_id) e.question_id, e.score
    FROM effective e
    JOIN preferred pr ON pr.question_id = e.question_id
    WHERE CASE WHEN (SELECT v FROM all_mode) THEN e.category_id = (SELECT id FROM gk)
               ELSE e.category_id IN (SELECT id FROM cat_tree) OR e.category_id = (SELECT id FROM gk) END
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
