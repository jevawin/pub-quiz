-- 2026-12-18 (Jamie, 999.24): shorter display names so every sub-category fits one line on a phone
-- (measured: these 25 wrapped at 390px). Slugs unchanged. Stored with 'and'; the web app shows '&'.
-- Old names (undo = set these back):
--   canadian-provinces: Canadian Provinces and Territories
--   champagne-and-sparkling-wine: Champagne and Sparkling Wine
--   company-logos-and-names: Company Logos and Name Origins
--   d-day: D-Day and the Normandy Landings
--   endangered-and-extinct-languages: Endangered and Extinct Languages
--   eponymous-clothing: Clothing Named After People
--   eponymous-diseases: Diseases Named After People
--   eponymous-scientific-units: Scientific Units Named After People
--   esports-and-competitive-gaming: Esports and Competitive Gaming
--   famous-sitcom-catchphrases: Famous Sitcom Catchphrases
--   fictional-languages: Fictional Languages in Film and TV
--   foreign-loanwords: Foreign Loanwords in English
--   golden-age-detective-fiction: Golden Age Detective Fiction
--   heavyweight-boxing-champions: Heavyweight Boxing Champions
--   longest-and-record-words: Longest and Record-Breaking Words
--   nobel-prize-winners-in-science: Nobel Prize Winners in Science
--   political-slogans-and-catchphrases: Political Slogans and Catchphrases
--   pterosaurs-and-marine-reptiles: Pterosaurs and Marine Reptiles
--   shakespearean-coinages: Words and Phrases Coined by Shakespeare
--   simpsons-couch-gags: Simpsons Couch Gags and Guest Stars
--   un-and-international-organisations: UN and International Organisations
--   unesco-world-heritage-sites: UNESCO World Heritage Sites
--   venomous-australian-animals: Venomous Australian Animals
--   weather-and-natural-phenomena: Weather and Natural Phenomena
--   writing-systems: Writing Systems and Alphabets
--   eponymous-foods: Foods Named After People
update public.categories c set name = v.name
from (values
  ('canadian-provinces', 'Canadian Provinces'),
  ('champagne-and-sparkling-wine', 'Champagne and Fizz'),
  ('company-logos-and-names', 'Brand Names and Logos'),
  ('d-day', 'D-Day Landings'),
  ('endangered-and-extinct-languages', 'Endangered Languages'),
  ('eponymous-clothing', 'Clothing'),
  ('eponymous-diseases', 'Diseases'),
  ('eponymous-scientific-units', 'Scientific Units'),
  ('esports-and-competitive-gaming', 'Esports'),
  ('famous-sitcom-catchphrases', 'Catchphrases'),
  ('fictional-languages', 'Fictional Languages'),
  ('foreign-loanwords', 'Loanwords in English'),
  ('golden-age-detective-fiction', 'Golden Age Crime'),
  ('heavyweight-boxing-champions', 'Heavyweight Champions'),
  ('longest-and-record-words', 'Record-Breaking Words'),
  ('nobel-prize-winners-in-science', 'Nobel Prize Winners'),
  ('political-slogans-and-catchphrases', 'Political Slogans'),
  ('pterosaurs-and-marine-reptiles', 'Flying and Sea Reptiles'),
  ('shakespearean-coinages', 'Shakespeare''s Coinages'),
  ('simpsons-couch-gags', 'Couch Gags and Guests'),
  ('un-and-international-organisations', 'International Bodies'),
  ('unesco-world-heritage-sites', 'World Heritage Sites'),
  ('venomous-australian-animals', 'Venomous Animals'),
  ('weather-and-natural-phenomena', 'Weather and Nature'),
  ('writing-systems', 'Alphabets and Scripts'),
  ('eponymous-foods', 'Foods')
) as v(slug, name)
where c.slug = v.slug;

-- Picker must not offer categories hidden by the weekly taxonomy review (00039 hidden_at).
create or replace function public.category_children(p_parent_slug text)
returns table (slug text, name text, question_count integer, has_children boolean)
language sql stable security definer set search_path to 'public'
as $function$
  with recursive
  kids as (
    select c.id, c.slug, c.name from categories c
    join categories p on p.id = c.parent_id
    where p.slug = p_parent_slug and c.hidden_at is null
  ),
  sub as (
    select b.anc, b.id from (
      select k.id as anc, k.id from kids k
      union all
      select g.id, g.id from categories g join kids k on g.parent_id = k.id where g.hidden_at is null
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
                 where g.parent_id = k.id and g.hidden_at is null and cg.n >= 10)
  from kids k left join counts ck on ck.anc = k.id
  order by k.name;
$function$;
