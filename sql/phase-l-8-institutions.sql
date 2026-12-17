-- Phase L.8 — give the researchers their institutions.
--
-- Edson Pindza's profile says "University of South Africa" and that is all
-- it says: a string. There is no University of South Africa on the map, no
-- pin in Pretoria, and no page listing the people there. The same is true
-- for 88 institutions.
--
-- researchers.current_affiliation is text. An institution on the map is a
-- row in public.entities, and the link between them is public.affiliations
-- — which entity-detail.tsx and researcher-detail.tsx both read, and which
-- has 25 rows for the 25 researchers that were seeded by hand. The 109
-- imported researchers got none, so their institutions exist only as
-- labels.
--
-- Everything needed is already in staging. Pindza's row carries
-- "University of South Africa", Pretoria, coordinates, and the ROR id
-- https://ror.org/048cwvf49.
--
-- This is also an established pattern rather than a new idea: several
-- current entities read "Added automatically from a researcher
-- affiliation. Details pending" — Cardiff, McMaster, Old Dominion,
-- Colorado State. Those have city = NULL. These will not.

-- ---------------------------------------------------------------------
-- Provenance
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS research_staging.imported_institutions (
  openalex_institution_id text PRIMARY KEY
    REFERENCES research_staging.institution_geo(openalex_institution_id),
  entity_id   text NOT NULL REFERENCES public.entities(id) ON DELETE CASCADE,
  was_created boolean NOT NULL,   -- false when matched to an entity that existed
  imported_at timestamptz NOT NULL DEFAULT now(),
  note        text
);

COMMENT ON TABLE research_staging.imported_institutions IS
  'Which OpenAlex institution became which entity. was_created = false means an existing entity was matched rather than a new one added, which is the row to check if a duplicate is ever suspected.';

-- ---------------------------------------------------------------------
-- One institution
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION research_staging.import_institution(p_inst_id text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'research_staging', 'public', 'extensions'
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

  /* Match an institution that is already on the map before adding a second
     copy of it — and match on country as well as name, which is not
     fussiness. Trigram similarity on university names is dominated by the
     boilerplate they share: "University of Vienna" scores 0.57 against
     "University of Virginia", "Brno University of Technology" scores 0.66
     against "Delft University of Technology". Eleven pairs cross a 0.55
     threshold and exactly one of them is the same institution. Requiring
     the country to agree leaves that one — University College London
     against "University College London (UCL)" — and rejects the rest,
     including "University College London Qatar", which is a different
     place in a different country. */
  SELECT e.id INTO v_entity
    FROM public.entities e
   WHERE lower(btrim(e.country)) = lower(btrim(g.country_name))
     AND similarity(lower(e.name), lower(g.display_name)) > 0.55
   ORDER BY similarity(lower(e.name), lower(g.display_name)) DESC
   LIMIT 1;

  IF v_entity IS NOT NULL THEN
    INSERT INTO research_staging.imported_institutions
      (openalex_institution_id, entity_id, was_created, note)
    VALUES (p_inst_id, v_entity, false,
            format('matched existing entity by name and country: %s', g.display_name));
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

  v_cat  := CASE WHEN g.inst_type = 'education' THEN 'University'
                 ELSE 'Research Institute' END;
  v_type := CASE g.inst_type
              WHEN 'education'  THEN 'Academic'
              WHEN 'government' THEN 'Public'
              WHEN 'nonprofit'  THEN 'Public'
              ELSE 'Research' END;

  /* A stable id derived from the source, not a timestamp. Re-running this
     cannot produce a second copy, and the id says where the row came
     from — the existing auto-added entities are called things like
     "entity-1786648309109-ae51192", which says only when. */
  v_entity := 'openalex-' || p_inst_id;

  INSERT INTO public.entities
    (id, name, category, type, country, city, latitude, longitude,
     description, slug, place_id, source_links, needs_review, categories_confirmed)
  VALUES (
    v_entity,
    btrim(g.display_name),
    v_cat,
    v_type,
    btrim(g.country_name),
    NULLIF(btrim(COALESCE(g.city, '')), ''),
    g.latitude,
    g.longitude,
    /* NOT NULL, so it cannot be left blank. Says what is known and admits
       what is not, rather than inventing a profile. */
    format('%s in %s. Added from the affiliation of researchers on this map; description pending review.',
           v_label,
           COALESCE(NULLIF(btrim(g.city), '') || ', ', '') || btrim(g.country_name)),
    public.unique_slug('entities', btrim(g.display_name), v_entity),
    v_place,
    CASE WHEN NULLIF(btrim(COALESCE(g.ror, '')), '') IS NOT NULL
         THEN jsonb_build_array(g.ror) ELSE '[]'::jsonb END,
    -- The description is a placeholder and should be in front of somebody.
    true,
    -- Nobody has assigned research categories to these.
    false
  );

  INSERT INTO research_staging.imported_institutions
    (openalex_institution_id, entity_id, was_created, note)
  VALUES (p_inst_id, v_entity, true, format('created from OpenAlex %s', p_inst_id));

  RETURN v_entity;
END; $function$;

REVOKE ALL ON FUNCTION research_staging.import_institution(text) FROM PUBLIC;

-- ---------------------------------------------------------------------
-- Every institution an imported researcher is placed at
-- ---------------------------------------------------------------------
DO $do$
DECLARE
  r record;
  failed int := 0;
BEGIN
  FOR r IN
    SELECT DISTINCT p.openalex_institution_id
      FROM research_staging.imported_researchers i
      JOIN research_staging.researcher_placement p USING (scholar_id)
     WHERE p.openalex_institution_id IS NOT NULL
  LOOP
    BEGIN
      PERFORM research_staging.import_institution(r.openalex_institution_id);
    EXCEPTION WHEN others THEN
      failed := failed + 1;
      RAISE NOTICE 'skipped %: %', r.openalex_institution_id, SQLERRM;
    END;
  END LOOP;
  IF failed > 0 THEN RAISE NOTICE '% institution(s) skipped', failed; END IF;
END $do$;

-- ---------------------------------------------------------------------
-- The link the pages actually read
-- ---------------------------------------------------------------------
-- researcher-detail.tsx and entity-detail.tsx both read public.affiliations.
-- researchers.entity_id is the older single pointer and is not used by
-- either, so it is left alone.
INSERT INTO public.affiliations (researcher_id, entity_id, is_primary)
SELECT i.researcher_id, ii.entity_id, true
  FROM research_staging.imported_researchers i
  JOIN research_staging.researcher_placement p USING (scholar_id)
  JOIN research_staging.imported_institutions ii
    ON ii.openalex_institution_id = p.openalex_institution_id
 WHERE NOT EXISTS (
         SELECT 1 FROM public.affiliations a
          WHERE a.researcher_id = i.researcher_id
            AND a.entity_id = ii.entity_id);

SELECT
  (SELECT count(*) FROM public.entities)                                           AS entities,
  (SELECT count(*) FROM research_staging.imported_institutions WHERE was_created)   AS institutions_added,
  (SELECT count(*) FROM research_staging.imported_institutions WHERE NOT was_created) AS matched_existing,
  (SELECT count(*) FROM public.affiliations)                                        AS affiliation_links,
  (SELECT count(*) FROM public.researchers r
    WHERE NOT EXISTS (SELECT 1 FROM public.affiliations a WHERE a.researcher_id = r.id)) AS researchers_still_unlinked;
