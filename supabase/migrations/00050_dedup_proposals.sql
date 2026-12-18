-- Dedup plan step 4a (2026-12-18): bank cleanup PROPOSALS for Jamie's review. Nothing here changes a question.
-- One row per published question that would be retired because another published question tests the SAME fact.
-- Applying (only on Jamie's go) = status 'parked' + parked_reason 'duplicate fact of <keeper>'; reverting = back to
-- 'published'. applied_at / reverted_at record that. Internal table: RLS on, no anon/authenticated access.
create table if not exists public.dedup_proposals (
  question_id uuid primary key references public.questions(id) on delete cascade,
  keeper_id uuid not null references public.questions(id) on delete cascade,
  fact_key text not null,
  cluster_size int not null,
  how text not null default 'exact',          -- 'exact' fact_key match | 'judge' (near-identical keys merged by Claude)
  created_at timestamptz not null default now(),
  applied_at timestamptz,
  reverted_at timestamptz
);
create index if not exists dedup_proposals_keeper_idx on public.dedup_proposals (keeper_id);
alter table public.dedup_proposals enable row level security;
revoke all on public.dedup_proposals from anon, authenticated;
