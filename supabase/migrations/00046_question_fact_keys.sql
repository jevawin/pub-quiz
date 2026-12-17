-- One-fact-per-question dedup, step 1 (2026-12-17): every question gets the FACT it tests.
--   fact_key       canonical "subject | relation | object" triple, lower-case, active voice
--                  (e.g. "alexander fleming | discovered | penicillin"). A reversed question tests the same fact
--                  and gets the same key; a different answer-tested detail (the year, Ernst Chain) does not.
--   fact_entities  canonical names (English Wikipedia article titles, lower-case) of the things in the fact,
--                  always including the correct answer. Step 2 finds dedup CANDIDATES by entity overlap and asks
--                  Claude "same fact?" — keys from different batches are not guaranteed identical, so the key is
--                  a label/fast path, never the only test.
--   fact_tagged_at when the tagger wrote the two above (NULL = not tagged yet).
--   fact_tag_model which model alias tagged it.
-- Additive only. Rollback: drop the four columns (and the two indexes).
alter table public.questions
  add column if not exists fact_key text,
  add column if not exists fact_entities text[],
  add column if not exists fact_tagged_at timestamptz,
  add column if not exists fact_tag_model text;

create index if not exists questions_fact_entities_gin on public.questions using gin (fact_entities);
create index if not exists questions_fact_key_idx on public.questions (fact_key);
