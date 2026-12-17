-- Promote the account that owns this project.
UPDATE public.profiles
   SET role = 'owner', is_active = true
 WHERE lower(email) = lower('admin@btechs.io');

SELECT 'roles' AS check, email, role, is_active FROM public.profiles ORDER BY role;

-- The two Christian K records, side by side, so the duplicate can be merged
-- deliberately rather than guessed at.
SELECT 'duplicate pair' AS check,
       id, name, slug, current_affiliation, role, country, city,
       entity_id,
       jsonb_array_length(coalesce(notable_papers,'[]'::jsonb)) AS papers,
       jsonb_array_length(coalesce(source_links,'[]'::jsonb))   AS links,
       left(coalesce(research_focus,''), 60) AS focus_preview,
       created_at
  FROM public.researchers
 WHERE slug LIKE 'christian-kummerle%'
 ORDER BY slug;
