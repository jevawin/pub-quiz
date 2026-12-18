-- Dedup plan step 4a (2026-12-18): near-identical fact keys that Claude judged to be the SAME fact
-- (e.g. "gay-lussac's law | relates | pressure and temperature of a gas" vs "… | states | gas pressure rises …").
-- fact_key -> canonical_key (the key in the merged group with the most questions). Used to build dedup_proposals
-- (how = 'judge'). Internal: RLS on, no anon/authenticated access.
create table if not exists public.fact_key_merges (
  fact_key text primary key,
  canonical_key text not null,
  created_at timestamptz not null default now()
);
alter table public.fact_key_merges enable row level security;
revoke all on public.fact_key_merges from anon, authenticated;
