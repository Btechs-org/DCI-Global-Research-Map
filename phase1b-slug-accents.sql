-- ===================================================================
-- Transliterate accented characters in slugs.
--
-- The first version stripped anything outside [a-z0-9], so "Kümmerle"
-- became "k-mmerle". unaccent() maps ü→u, ã→a, é→e etc. before the
-- regex runs. Safe to regenerate now: no slug has been published yet.
-- ===================================================================

CREATE EXTENSION IF NOT EXISTS unaccent;

-- unaccent() is STABLE, not IMMUTABLE, so it cannot be used directly inside
-- an IMMUTABLE function or an index expression. Pinning the dictionary makes
-- the wrapper safely immutable — the standard workaround.
CREATE OR REPLACE FUNCTION public.immutable_unaccent(TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT public.unaccent('public.unaccent'::regdictionary, $1);
$$;

CREATE OR REPLACE FUNCTION public.slugify(txt TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT NULLIF(
    trim(BOTH '-' FROM
      regexp_replace(
        regexp_replace(
          lower(public.immutable_unaccent(coalesce(txt,''))),
          '[^a-z0-9]+', '-', 'g'),
        '-{2,}', '-', 'g')
    ), '');
$$;

-- Regenerate every slug with the corrected function.
UPDATE public.entities    SET slug = NULL;
UPDATE public.researchers SET slug = NULL;
UPDATE public.entities e    SET slug = public.unique_slug('entities',    e.name, e.id::text);
UPDATE public.researchers r SET slug = public.unique_slug('researchers', r.name, r.id::text);

NOTIFY pgrst, 'reload schema';

-- Previously mangled names, now corrected
SELECT 'fixed' AS check, name, slug FROM public.researchers
 WHERE name ~ '[^\x00-\x7F]' ORDER BY name;

-- Likely duplicates: names that differ only by accents now collide, so the
-- second one carries a -2 suffix. Worth merging by hand.
SELECT 'possible duplicate' AS check, name, slug FROM public.researchers
 WHERE slug ~ '-[0-9]+$' ORDER BY slug;
SELECT 'possible duplicate' AS check, name, slug FROM public.entities
 WHERE slug ~ '-[0-9]+$' ORDER BY slug;
