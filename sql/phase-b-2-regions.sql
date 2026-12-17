-- ===================================================================
-- PHASE B.2 — Regions
--
-- Regions cannot live in the places tree: Latin America spans North and
-- South America, the Middle East spans Asia and Africa. So membership is
-- many-to-many, and a country can belong to several regions at once.
--
-- Region is DERIVED from country. Nobody tags anything: an institution in
-- Argentina appears under Latin America automatically.
-- ===================================================================
SET search_path = public, extensions;

CREATE TABLE IF NOT EXISTS public.place_regions (
  place_id  UUID NOT NULL REFERENCES public.places(id) ON DELETE CASCADE,
  region_id UUID NOT NULL REFERENCES public.places(id) ON DELETE CASCADE,
  PRIMARY KEY (place_id, region_id),
  CHECK (place_id <> region_id)
);
CREATE INDEX IF NOT EXISTS idx_place_regions_region ON public.place_regions(region_id);

-- Regions have no parent: they are a cross-cutting grouping, not a level
-- in the continent hierarchy.
INSERT INTO public.places (kind, name, slug) VALUES
  ('region','Latin America & Caribbean','latin-america'),
  ('region','Caribbean','caribbean'),
  ('region','Sub-Saharan Africa','sub-saharan-africa'),
  ('region','Middle East & North Africa','mena'),
  ('region','Southeast Asia','southeast-asia'),
  ('region','South Asia','south-asia'),
  ('region','East Asia','east-asia'),
  ('region','Central Asia','central-asia'),
  ('region','Nordics','nordics'),
  ('region','Western Europe','western-europe'),
  ('region','Eastern Europe','eastern-europe')
ON CONFLICT (slug) DO NOTHING;

-- Membership by ISO code.
WITH r AS (SELECT id, slug FROM public.places WHERE kind = 'region'),
     c AS (SELECT id, iso_code FROM public.places WHERE kind = 'country')
INSERT INTO public.place_regions (place_id, region_id)
SELECT c.id, r.id
  FROM (VALUES
    ('latin-america', ARRAY['MX','GT','BZ','SV','HN','NI','CR','PA','CU','DO','HT','JM','TT','BB','BS','AG','DM','GD','KN','LC','VC','AR','BO','BR','CL','CO','EC','GY','PY','PE','SR','UY','VE']),
    ('caribbean',     ARRAY['CU','DO','HT','JM','TT','BB','BS','AG','DM','GD','KN','LC','VC']),
    ('sub-saharan-africa', ARRAY['AO','BJ','BW','BF','BI','CM','CV','CF','TD','KM','CD','CG','DJ','GQ','ER','SZ','ET','GA','GM','GH','GN','GW','CI','KE','LS','LR','MG','MW','ML','MR','MU','MZ','NA','NE','NG','RW','ST','SN','SC','SL','SO','ZA','SS','TZ','TG','UG','ZM','ZW']),
    ('mena',          ARRAY['DZ','EG','LY','MA','TN','SD','BH','IQ','IR','IL','JO','KW','LB','OM','PS','QA','SA','SY','AE','YE','TR']),
    ('southeast-asia',ARRAY['BN','KH','ID','LA','MY','MM','PH','SG','TH','TL','VN']),
    ('south-asia',    ARRAY['AF','BD','BT','IN','MV','NP','PK','LK']),
    ('east-asia',     ARRAY['CN','JP','KP','KR','MN','TW']),
    ('central-asia',  ARRAY['KZ','KG','TJ','TM','UZ']),
    ('nordics',       ARRAY['DK','FI','IS','NO','SE']),
    ('western-europe',ARRAY['AT','BE','FR','DE','IE','LI','LU','MC','NL','CH','GB','PT','ES','IT','MT','AD','SM','VA']),
    ('eastern-europe',ARRAY['AL','BY','BA','BG','HR','CZ','EE','HU','XK','LV','LT','MD','ME','MK','PL','RO','RU','RS','SK','SI','UA'])
  ) AS v(region_slug, isos)
  JOIN r ON r.slug = v.region_slug
  JOIN c ON c.iso_code = ANY(v.isos)
ON CONFLICT DO NOTHING;

-- ---------- One function for every geographic filter -----------------
-- Handles a continent (walks the tree), a region (membership table), or a
-- country (itself), so the API has a single call regardless of granularity.
CREATE OR REPLACE FUNCTION public.place_ids_for(p_slug TEXT)
RETURNS TABLE (id UUID) LANGUAGE plpgsql STABLE AS $$
DECLARE v_kind TEXT; v_id UUID;
BEGIN
  SELECT p.kind, p.id INTO v_kind, v_id FROM public.places p WHERE p.slug = p_slug;
  IF v_id IS NULL THEN RETURN; END IF;

  IF v_kind = 'region' THEN
    RETURN QUERY SELECT pr.place_id FROM public.place_regions pr WHERE pr.region_id = v_id;
  ELSE
    RETURN QUERY
      WITH RECURSIVE tree AS (
        SELECT v_id AS id
        UNION ALL
        SELECT ch.id FROM public.places ch JOIN tree t ON ch.parent_id = t.id
      ) SELECT tree.id FROM tree;
  END IF;
END; $$;

ALTER TABLE public.place_regions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read place_regions" ON public.place_regions;
CREATE POLICY "Public read place_regions" ON public.place_regions FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admin write place_regions" ON public.place_regions;
CREATE POLICY "Admin write place_regions" ON public.place_regions
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
GRANT SELECT ON public.place_regions TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.place_regions TO authenticated;

-- ---------- Make needs_review mean something --------------------------
-- B.1 flagged all 30 entities, which makes the flag useless as a signal.
-- Separate "this record is incomplete" from "these inferred categories
-- want confirming".
ALTER TABLE public.entities    ADD COLUMN IF NOT EXISTS categories_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.researchers ADD COLUMN IF NOT EXISTS categories_confirmed BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE public.entities SET needs_review = FALSE;
UPDATE public.entities SET needs_review = TRUE
 WHERE contributor_type_id IS NULL                       -- unclassified
    OR city IS NULL                                      -- no city to place it by
    OR description LIKE 'Added automatically from a researcher affiliation%';
UPDATE public.researchers SET needs_review = FALSE;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ---------------------------------------------
SELECT 'region membership' AS check, r.name AS region, count(*) AS countries
  FROM public.place_regions pr JOIN public.places r ON r.id = pr.region_id
 GROUP BY r.name ORDER BY r.name;

-- What your current data looks like by region.
SELECT 'entities by region' AS check, r.name AS region, count(DISTINCT e.id) AS n
  FROM public.entities e
  JOIN public.place_regions pr ON pr.place_id = e.place_id
  JOIN public.places r ON r.id = pr.region_id
 GROUP BY r.name ORDER BY n DESC, r.name;

-- The tags we dropped, now derived instead. Should return the same hubs.
SELECT 'derived, not tagged' AS check, e.name, r.name AS region
  FROM public.entities e
  JOIN public.place_regions pr ON pr.place_id = e.place_id
  JOIN public.places r ON r.id = pr.region_id
 WHERE r.slug IN ('latin-america','mena','southeast-asia','sub-saharan-africa')
 ORDER BY r.name, e.name;

SELECT 'needs review now' AS check,
       count(*) FILTER (WHERE needs_review) AS incomplete,
       count(*) FILTER (WHERE NOT categories_confirmed) AS categories_unconfirmed,
       count(*) AS total
  FROM public.entities;
