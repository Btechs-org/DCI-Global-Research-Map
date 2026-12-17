-- Phase L.9 — match institution names word for word, and undo the damage
-- done by not doing that.
--
-- phase-l-8 matched an OpenAlex institution to an existing entity using
-- trigram similarity above 0.55, with the country required to agree. I
-- checked that against the data and found one match — University College
-- London against "University College London (UCL)" — and shipped it.
--
-- It made four, and three were wrong:
--
--   University of Pisa             -> University of Turin        (0.56)
--   University of Technology Sydney-> The University of Sydney    (0.63)
--   Shandong University            -> Shaoyang University         (0.60)
--
-- Same country every time, so the country check could not help. Three
-- researchers ended up listed at institutions they have no connection to,
-- which is worse than a missing affiliation: it is a false statement about
-- a named person, on a public page.
--
-- There was never a reason to be approximate. "University of Pisa" and
-- "University of Turin" are different strings. Institution names arrive
-- from OpenAlex already canonical, and the only thing a comparison has to
-- survive is punctuation and a trailing acronym in brackets. So: exact
-- match on a normalised name, nothing else. No scores, no thresholds, no
-- country tiebreaker — if the names are not the same name, it is not the
-- same institution and a new entity is correct.

CREATE OR REPLACE FUNCTION research_staging.norm_name(p text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  /* Lowercased, accents folded, a trailing or inline "(ACRONYM)" dropped,
     whitespace collapsed. Enough to make "University College London (UCL)"
     and "University College London" the same string, and not enough to
     make any two different institutions the same string. */
  SELECT NULLIF(btrim(regexp_replace(
           regexp_replace(lower(public.unaccent(COALESCE(p, ''))), '\s*\([^)]*\)', '', 'g'),
           '\s+', ' ', 'g')), '')
$function$;

-- ---------------------------------------------------------------------
-- 1. Unpick the bad merges
-- ---------------------------------------------------------------------
-- Found by rule rather than by listing the three ids, so anything else
-- that slipped through the same way is caught with them: any institution
-- recorded as "matched an existing entity" whose name is not actually that
-- entity's name.
CREATE TEMP TABLE bad_merges AS
SELECT ii.openalex_institution_id, ii.entity_id, g.display_name, e.name AS wrong_entity
  FROM research_staging.imported_institutions ii
  JOIN research_staging.institution_geo g USING (openalex_institution_id)
  JOIN public.entities e ON e.id = ii.entity_id
 WHERE NOT ii.was_created
   AND research_staging.norm_name(e.name) IS DISTINCT FROM research_staging.norm_name(g.display_name);

-- The affiliation rows that put people at the wrong institution.
DELETE FROM public.affiliations a
 USING research_staging.imported_researchers i,
       research_staging.researcher_placement p,
       bad_merges b
 WHERE a.researcher_id = i.researcher_id
   AND p.scholar_id = i.scholar_id
   AND p.openalex_institution_id = b.openalex_institution_id
   AND a.entity_id = b.entity_id;

DELETE FROM research_staging.imported_institutions ii
 USING bad_merges b
 WHERE ii.openalex_institution_id = b.openalex_institution_id;

-- ---------------------------------------------------------------------
-- 2. Exact matching from here on
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION research_staging.import_institution(p_inst_id text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'research_staging', 'public'
AS $function$
DECLARE
  g        record;
  v_entity text;
  v_place  uuid;
  v_cat    text;
  v_type   text;
  v_label  text;
BEGIN
  SELECT entity_id INTO v_entity
    FROM research_staging.imported_institutions WHERE openalex_institution_id = p_inst_id;
  IF v_entity IS NOT NULL THEN RETURN v_entity; END IF;

  SELECT * INTO g FROM research_staging.institution_geo WHERE openalex_institution_id = p_inst_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'No institution cached for %', p_inst_id; END IF;
  IF g.latitude IS NULL OR g.longitude IS NULL THEN
    RAISE EXCEPTION '% has no coordinates; entities.latitude is NOT NULL', g.display_name;
  END IF;

  /* The same name, or a new entity. That is the whole rule. */
  SELECT e.id INTO v_entity
    FROM public.entities e
   WHERE research_staging.norm_name(e.name) = research_staging.norm_name(g.display_name)
   ORDER BY e.created_at NULLS LAST
   LIMIT 1;

  IF v_entity IS NOT NULL THEN
    INSERT INTO research_staging.imported_institutions
      (openalex_institution_id, entity_id, was_created, note)
    VALUES (p_inst_id, v_entity, false, format('same name as an existing entity: %s', g.display_name));
    RETURN v_entity;
  END IF;

  SELECT id INTO v_place FROM public.places
   WHERE lower(btrim(name)) = lower(btrim(g.country_name)) LIMIT 1;

  v_label := CASE g.inst_type
    WHEN 'education'  THEN 'University'
    WHEN 'government' THEN 'Government body'
    WHEN 'nonprofit'  THEN 'Non-profit organisation'
    WHEN 'company'    THEN 'Company'
    WHEN 'facility'   THEN 'Research facility'
    WHEN 'healthcare' THEN 'Healthcare institution'
    ELSE 'Research organisation' END;
  v_cat  := CASE WHEN g.inst_type = 'education' THEN 'University' ELSE 'Research Institute' END;
  v_type := CASE g.inst_type
              WHEN 'education'  THEN 'Academic'
              WHEN 'government' THEN 'Public'
              WHEN 'nonprofit'  THEN 'Public'
              ELSE 'Research' END;

  v_entity := 'openalex-' || p_inst_id;

  INSERT INTO public.entities
    (id, name, category, type, country, city, latitude, longitude,
     description, slug, place_id, source_links, needs_review, categories_confirmed)
  VALUES (
    v_entity, btrim(g.display_name), v_cat, v_type,
    btrim(g.country_name), NULLIF(btrim(COALESCE(g.city, '')), ''),
    g.latitude, g.longitude,
    format('%s in %s. Added from the affiliation of researchers on this map; description pending review.',
           v_label, COALESCE(NULLIF(btrim(g.city), '') || ', ', '') || btrim(g.country_name)),
    public.unique_slug('entities', btrim(g.display_name), v_entity),
    v_place,
    CASE WHEN NULLIF(btrim(COALESCE(g.ror, '')), '') IS NOT NULL
         THEN jsonb_build_array(g.ror) ELSE '[]'::jsonb END,
    true, false
  );

  INSERT INTO research_staging.imported_institutions
    (openalex_institution_id, entity_id, was_created, note)
  VALUES (p_inst_id, v_entity, true, format('created from OpenAlex %s', p_inst_id));

  RETURN v_entity;
END; $function$;

REVOKE ALL ON FUNCTION research_staging.import_institution(text) FROM PUBLIC;

-- ---------------------------------------------------------------------
-- 3. Create the three that should have been created, and relink
-- ---------------------------------------------------------------------
DO $do$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT p.openalex_institution_id
      FROM research_staging.imported_researchers i
      JOIN research_staging.researcher_placement p USING (scholar_id)
     WHERE p.openalex_institution_id IS NOT NULL
  LOOP
    PERFORM research_staging.import_institution(r.openalex_institution_id);
  END LOOP;
END $do$;

INSERT INTO public.affiliations (researcher_id, entity_id, is_primary)
SELECT i.researcher_id, ii.entity_id, true
  FROM research_staging.imported_researchers i
  JOIN research_staging.researcher_placement p USING (scholar_id)
  JOIN research_staging.imported_institutions ii
    ON ii.openalex_institution_id = p.openalex_institution_id
 WHERE NOT EXISTS (
         SELECT 1 FROM public.affiliations a
          WHERE a.researcher_id = i.researcher_id AND a.entity_id = ii.entity_id);

-- ---------------------------------------------------------------------
-- 4. Roles — this did not run last time
-- ---------------------------------------------------------------------
-- affiliations.role is what the entity page prints beside each name, and
-- only the 25 hand-seeded rows have one. The role is sitting in the
-- workbook's affiliation string, which was replaced for display precisely
-- because it read as a CV line.
WITH titles(pattern, label) AS (VALUES
  ('associate professor',          'Associate Professor'),
  ('assistant research professor', 'Assistant Research Professor'),
  ('assistant professor',          'Assistant Professor'),
  ('adjunct professor',            'Adjunct Professor'),
  ('visiting professor',           'Visiting Professor'),
  ('full professor',               'Professor'),
  ('professor',                    'Professor'),
  ('senior lecturer',              'Senior Lecturer'),
  ('lecturer',                     'Lecturer'),
  ('reader',                       'Reader'),
  ('postdoctoral researcher',      'Postdoctoral Researcher'),
  ('postdoctoral fellow',          'Postdoctoral Fellow'),
  ('postdoc',                      'Postdoc'),
  ('phd candidate',                'PhD Candidate'),
  ('ph.d. candidate',              'PhD Candidate'),
  ('phd student',                  'PhD Student'),
  ('ph.d. student',                'PhD Student'),
  ('doctoral researcher',          'Doctoral Researcher'),
  ('research fellow',              'Research Fellow'),
  ('senior researcher',            'Senior Researcher'),
  ('research scientist',           'Research Scientist'),
  ('scientist',                    'Scientist'),
  ('group leader',                 'Group Leader'),
  ('research director',            'Research Director'),
  ('director',                     'Director'),
  ('dean',                         'Dean'),
  ('chair',                        'Chair'),
  ('researcher',                   'Researcher')
), best AS (
  SELECT i.researcher_id, ii.entity_id,
         (SELECT t.label FROM titles t
           WHERE position(t.pattern IN lower(r.affiliation_raw)) > 0
           -- Longest first, so an associate professor is not demoted by regex.
           ORDER BY length(t.pattern) DESC LIMIT 1) AS role_label
    FROM research_staging.imported_researchers i
    JOIN research_staging.scholar_researchers r USING (scholar_id)
    JOIN research_staging.researcher_placement p USING (scholar_id)
    JOIN research_staging.imported_institutions ii
      ON ii.openalex_institution_id = p.openalex_institution_id
   WHERE NULLIF(btrim(COALESCE(r.affiliation_raw, '')), '') IS NOT NULL
)
UPDATE public.affiliations a
   SET role = best.role_label
  FROM best
 WHERE a.researcher_id = best.researcher_id
   AND a.entity_id     = best.entity_id
   AND best.role_label IS NOT NULL
   AND a.role IS NULL;

SELECT
  (SELECT count(*) FROM bad_merges)                                      AS merges_undone,
  (SELECT count(*) FROM public.entities)                                 AS entities,
  (SELECT count(*) FROM public.affiliations)                             AS affiliations,
  (SELECT count(*) FROM public.affiliations WHERE role IS NOT NULL)      AS with_role,
  (SELECT count(*) FROM research_staging.imported_institutions ii
     JOIN research_staging.institution_geo g USING (openalex_institution_id)
     JOIN public.entities e ON e.id = ii.entity_id
    WHERE research_staging.norm_name(e.name)
          IS DISTINCT FROM research_staging.norm_name(g.display_name))    AS remaining_mismatches,
  (SELECT count(*) FROM public.researchers r
    WHERE NOT EXISTS (SELECT 1 FROM public.affiliations a WHERE a.researcher_id = r.id)) AS unlinked;
