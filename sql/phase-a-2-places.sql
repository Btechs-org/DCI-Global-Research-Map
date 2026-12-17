-- ===================================================================
-- PHASE A.2 — Geography
--
-- Self-referencing hierarchy: continent -> country. Continent is never
-- asked for; it is derived from the country the submitter picks.
-- Cities stay as free text on the record (see the proposal: seeding
-- world cities is a lot of data for very little gain at this size).
--
-- Additive. Nothing reads these yet.
-- ===================================================================

-- Trigram indexes below need pg_trgm. Supabase may place extensions in the
-- `extensions` schema rather than public, so widen search_path first — that
-- way gin_trgm_ops resolves whether the extension is already installed there
-- or gets created here.
SET search_path = public, extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE TABLE IF NOT EXISTS public.places (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id  UUID REFERENCES public.places(id) ON DELETE RESTRICT,
  kind       TEXT NOT NULL CHECK (kind IN ('continent','country','region')),
  name       TEXT NOT NULL,
  slug       TEXT NOT NULL UNIQUE,
  iso_code   TEXT UNIQUE,                    -- ISO-3166 alpha-2, countries only
  latitude   DOUBLE PRECISION,
  longitude  DOUBLE PRECISION,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_places_parent ON public.places(parent_id);
CREATE INDEX IF NOT EXISTS idx_places_kind   ON public.places(kind);
CREATE INDEX IF NOT EXISTS idx_places_name_trgm ON public.places USING gin (name gin_trgm_ops);

CREATE OR REPLACE FUNCTION public.set_place_slug()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.slug IS NULL OR NEW.slug = '' THEN NEW.slug := public.slugify(NEW.name); END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS set_places_slug ON public.places;
CREATE TRIGGER set_places_slug BEFORE INSERT OR UPDATE ON public.places
  FOR EACH ROW EXECUTE FUNCTION public.set_place_slug();

-- ---------- Continents ----------
INSERT INTO public.places (kind, name, slug, latitude, longitude) VALUES
  ('continent','Africa','africa',            -8.78,   34.51),
  ('continent','Asia','asia',                34.05,  100.62),
  ('continent','Europe','europe',            54.53,   15.26),
  ('continent','North America','north-america', 54.53, -105.26),
  ('continent','South America','south-america', -8.78, -55.49),
  ('continent','Oceania','oceania',         -22.74,  140.02),
  ('continent','Antarctica','antarctica',   -75.25,   -0.07)
ON CONFLICT (slug) DO NOTHING;

-- ---------- Countries ----------
-- ISO-3166 alpha-2 with continent parent. Seeded in full so the
-- submission form's autocomplete works for anywhere, not just the
-- 12 countries currently represented.
WITH c AS (SELECT id, slug FROM public.places WHERE kind = 'continent')
INSERT INTO public.places (parent_id, kind, name, slug, iso_code)
SELECT c.id, 'country', v.name, public.slugify(v.name), v.iso
FROM (VALUES
  -- Africa
  ('Algeria','DZ','africa'),('Angola','AO','africa'),('Benin','BJ','africa'),('Botswana','BW','africa'),
  ('Burkina Faso','BF','africa'),('Burundi','BI','africa'),('Cameroon','CM','africa'),('Cape Verde','CV','africa'),
  ('Central African Republic','CF','africa'),('Chad','TD','africa'),('Comoros','KM','africa'),
  ('Democratic Republic of the Congo','CD','africa'),('Republic of the Congo','CG','africa'),
  ('Djibouti','DJ','africa'),('Egypt','EG','africa'),('Equatorial Guinea','GQ','africa'),('Eritrea','ER','africa'),
  ('Eswatini','SZ','africa'),('Ethiopia','ET','africa'),('Gabon','GA','africa'),('Gambia','GM','africa'),
  ('Ghana','GH','africa'),('Guinea','GN','africa'),('Guinea-Bissau','GW','africa'),('Ivory Coast','CI','africa'),
  ('Kenya','KE','africa'),('Lesotho','LS','africa'),('Liberia','LR','africa'),('Libya','LY','africa'),
  ('Madagascar','MG','africa'),('Malawi','MW','africa'),('Mali','ML','africa'),('Mauritania','MR','africa'),
  ('Mauritius','MU','africa'),('Morocco','MA','africa'),('Mozambique','MZ','africa'),('Namibia','NA','africa'),
  ('Niger','NE','africa'),('Nigeria','NG','africa'),('Rwanda','RW','africa'),('Sao Tome and Principe','ST','africa'),
  ('Senegal','SN','africa'),('Seychelles','SC','africa'),('Sierra Leone','SL','africa'),('Somalia','SO','africa'),
  ('South Africa','ZA','africa'),('South Sudan','SS','africa'),('Sudan','SD','africa'),('Tanzania','TZ','africa'),
  ('Togo','TG','africa'),('Tunisia','TN','africa'),('Uganda','UG','africa'),('Zambia','ZM','africa'),
  ('Zimbabwe','ZW','africa'),
  -- Asia
  ('Afghanistan','AF','asia'),('Armenia','AM','asia'),('Azerbaijan','AZ','asia'),('Bahrain','BH','asia'),
  ('Bangladesh','BD','asia'),('Bhutan','BT','asia'),('Brunei','BN','asia'),('Cambodia','KH','asia'),
  ('China','CN','asia'),('Cyprus','CY','asia'),('Georgia','GE','asia'),('India','IN','asia'),
  ('Indonesia','ID','asia'),('Iran','IR','asia'),('Iraq','IQ','asia'),('Israel','IL','asia'),
  ('Japan','JP','asia'),('Jordan','JO','asia'),('Kazakhstan','KZ','asia'),('Kuwait','KW','asia'),
  ('Kyrgyzstan','KG','asia'),('Laos','LA','asia'),('Lebanon','LB','asia'),('Malaysia','MY','asia'),
  ('Maldives','MV','asia'),('Mongolia','MN','asia'),('Myanmar','MM','asia'),('Nepal','NP','asia'),
  ('North Korea','KP','asia'),('Oman','OM','asia'),('Pakistan','PK','asia'),('Palestine','PS','asia'),
  ('Philippines','PH','asia'),('Qatar','QA','asia'),('Saudi Arabia','SA','asia'),('Singapore','SG','asia'),
  ('South Korea','KR','asia'),('Sri Lanka','LK','asia'),('Syria','SY','asia'),('Taiwan','TW','asia'),
  ('Tajikistan','TJ','asia'),('Thailand','TH','asia'),('Timor-Leste','TL','asia'),('Turkey','TR','asia'),
  ('Turkmenistan','TM','asia'),('United Arab Emirates','AE','asia'),('Uzbekistan','UZ','asia'),
  ('Vietnam','VN','asia'),('Yemen','YE','asia'),
  -- Europe
  ('Albania','AL','europe'),('Andorra','AD','europe'),('Austria','AT','europe'),('Belarus','BY','europe'),
  ('Belgium','BE','europe'),('Bosnia and Herzegovina','BA','europe'),('Bulgaria','BG','europe'),
  ('Croatia','HR','europe'),('Czechia','CZ','europe'),('Denmark','DK','europe'),('Estonia','EE','europe'),
  ('Finland','FI','europe'),('France','FR','europe'),('Germany','DE','europe'),('Greece','GR','europe'),
  ('Hungary','HU','europe'),('Iceland','IS','europe'),('Ireland','IE','europe'),('Italy','IT','europe'),
  ('Kosovo','XK','europe'),('Latvia','LV','europe'),('Liechtenstein','LI','europe'),('Lithuania','LT','europe'),
  ('Luxembourg','LU','europe'),('Malta','MT','europe'),('Moldova','MD','europe'),('Monaco','MC','europe'),
  ('Montenegro','ME','europe'),('Netherlands','NL','europe'),('North Macedonia','MK','europe'),
  ('Norway','NO','europe'),('Poland','PL','europe'),('Portugal','PT','europe'),('Romania','RO','europe'),
  ('Russia','RU','europe'),('San Marino','SM','europe'),('Serbia','RS','europe'),('Slovakia','SK','europe'),
  ('Slovenia','SI','europe'),('Spain','ES','europe'),('Sweden','SE','europe'),('Switzerland','CH','europe'),
  ('Ukraine','UA','europe'),('United Kingdom','GB','europe'),('Vatican City','VA','europe'),
  -- North America
  ('Antigua and Barbuda','AG','north-america'),('Bahamas','BS','north-america'),('Barbados','BB','north-america'),
  ('Belize','BZ','north-america'),('Canada','CA','north-america'),('Costa Rica','CR','north-america'),
  ('Cuba','CU','north-america'),('Dominica','DM','north-america'),('Dominican Republic','DO','north-america'),
  ('El Salvador','SV','north-america'),('Grenada','GD','north-america'),('Guatemala','GT','north-america'),
  ('Haiti','HT','north-america'),('Honduras','HN','north-america'),('Jamaica','JM','north-america'),
  ('Mexico','MX','north-america'),('Nicaragua','NI','north-america'),('Panama','PA','north-america'),
  ('Saint Kitts and Nevis','KN','north-america'),('Saint Lucia','LC','north-america'),
  ('Saint Vincent and the Grenadines','VC','north-america'),('Trinidad and Tobago','TT','north-america'),
  ('United States','US','north-america'),
  -- South America
  ('Argentina','AR','south-america'),('Bolivia','BO','south-america'),('Brazil','BR','south-america'),
  ('Chile','CL','south-america'),('Colombia','CO','south-america'),('Ecuador','EC','south-america'),
  ('Guyana','GY','south-america'),('Paraguay','PY','south-america'),('Peru','PE','south-america'),
  ('Suriname','SR','south-america'),('Uruguay','UY','south-america'),('Venezuela','VE','south-america'),
  -- Oceania
  ('Australia','AU','oceania'),('Fiji','FJ','oceania'),('Kiribati','KI','oceania'),
  ('Marshall Islands','MH','oceania'),('Micronesia','FM','oceania'),('Nauru','NR','oceania'),
  ('New Zealand','NZ','oceania'),('Palau','PW','oceania'),('Papua New Guinea','PG','oceania'),
  ('Samoa','WS','oceania'),('Solomon Islands','SB','oceania'),('Tonga','TO','oceania'),
  ('Tuvalu','TV','oceania'),('Vanuatu','VU','oceania')
) AS v(name, iso, continent)
JOIN c ON c.slug = v.continent
ON CONFLICT (iso_code) DO NOTHING;

-- ---------- Link columns ----------
ALTER TABLE public.entities    ADD COLUMN IF NOT EXISTS place_id UUID REFERENCES public.places(id);
ALTER TABLE public.researchers ADD COLUMN IF NOT EXISTS place_id UUID REFERENCES public.places(id);
CREATE INDEX IF NOT EXISTS idx_entities_place    ON public.entities(place_id);
CREATE INDEX IF NOT EXISTS idx_researchers_place ON public.researchers(place_id);

-- "All African institutions" in one query, at any depth.
CREATE OR REPLACE FUNCTION public.place_descendants(p_slug TEXT)
RETURNS TABLE (id UUID) LANGUAGE sql STABLE AS $$
  WITH RECURSIVE tree AS (
    SELECT p.id FROM public.places p WHERE p.slug = p_slug
    UNION ALL
    SELECT ch.id FROM public.places ch JOIN tree ON ch.parent_id = tree.id
  )
  SELECT id FROM tree;
$$;

ALTER TABLE public.places ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read places" ON public.places;
CREATE POLICY "Public read places" ON public.places FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admin write places" ON public.places;
CREATE POLICY "Admin write places" ON public.places
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
GRANT SELECT ON public.places TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.places TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ----------
SELECT 'places by kind' AS check, kind, count(*) FROM public.places GROUP BY kind ORDER BY kind;

-- Every country currently in use must resolve, or backfill will miss rows.
SELECT 'country match' AS check, e.country,
       CASE WHEN p.id IS NULL THEN 'NO MATCH — needs an alias' ELSE 'ok → ' || parent.name END AS result
  FROM (SELECT DISTINCT country FROM public.entities
        UNION SELECT DISTINCT country FROM public.researchers WHERE country IS NOT NULL) e
  LEFT JOIN public.places p ON lower(p.name) = lower(e.country) AND p.kind = 'country'
  LEFT JOIN public.places parent ON parent.id = p.parent_id
 ORDER BY result, e.country;
