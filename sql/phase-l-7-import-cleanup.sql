-- Phase L.7 — three things the first import got wrong.
--
-- The import worked: 109 researchers, 842 works, 989 authorship links. The
-- problems below are all visible on the map rather than in the data model,
-- which is why they only showed up once something was actually on it.

-- ---------------------------------------------------------------------
-- 1. Affiliation labels are job titles
-- ---------------------------------------------------------------------
-- import_researcher preferred the workbook's affiliation string when its
-- token overlap with the verified institution name was high. The reasoning
-- was that the workbook is the authority. The flaw: "Lecturer at the
-- University of Sydney" overlaps "University of Sydney" almost perfectly,
-- so the rule kept the job title. 19 of the 109 read like a CV line
-- rather than an institution:
--
--   "Lecturer at the University of Sydney"
--   "Mitacs Accelerate Postdoctoral Fellow, York University"
--   "Postdoc at University of Vienna, Research Group Security and Privacy"
--   "former RSM@IBM Research"
--
-- All 109 have a verified institution name, and for a placed researcher
-- the institution's country already agrees with the workbook's — that is
-- what placed means. So the clean name is safe to show. The workbook
-- string is not lost: it stays in scholar_researchers.affiliation_raw,
-- which remains the authority on whether somebody is included at all.
UPDATE public.researchers r
   SET current_affiliation = NULLIF(btrim(g.display_name), ''),
       updated_at = now()
  FROM research_staging.imported_researchers i,
       research_staging.researcher_placement p,
       research_staging.institution_geo g
 WHERE i.researcher_id = r.id
   AND p.scholar_id = i.scholar_id
   AND g.openalex_institution_id = p.openalex_institution_id
   AND NULLIF(btrim(g.display_name), '') IS NOT NULL
   AND r.current_affiliation IS DISTINCT FROM NULLIF(btrim(g.display_name), '');

-- ---------------------------------------------------------------------
-- 2. The 65 merged versions were never recorded
-- ---------------------------------------------------------------------
-- import_work was meant to record the other versions of a repeated title
-- against the same work, with is_primary = false. It recorded none,
-- because of an ordering it could not see: the sibling rows were selected
-- with action = 'merge_into_primary', but work_import_plan derives action
-- live, and the moment the primary was inserted into public.works the
-- siblings started matching a live title and their action became
-- 'link_to_existing'. The WHERE clause then matched nothing.
--
-- The map is right either way — one row per title, no duplicates — but
-- provenance is incomplete, which is the thing provenance exists not to
-- be. 65 staging works are represented on the map with no record saying
-- so, and a rollback by category would miss every one of them.
INSERT INTO research_staging.imported_works
  (openalex_id, work_id, scope_kind_at_import, is_primary, note)
SELECT c.openalex_id, iw.work_id, c.scope_kind, false,
       'same title as ' || iw.openalex_id || ', different DOI'
  FROM research_staging.map_candidates c
  JOIN public.works w
    ON lower(btrim(w.title)) = lower(btrim(c.title))
  JOIN research_staging.imported_works iw
    ON iw.work_id = w.id AND iw.is_primary
 WHERE NOT EXISTS (
         SELECT 1 FROM research_staging.imported_works x
          WHERE x.openalex_id = c.openalex_id)
ON CONFLICT (openalex_id) DO NOTHING;

-- Now that those versions are attached, pick up any authorship they carry
-- that the primary did not. A preprint and its published record often
-- credit the same people, but not always the same set, and the whole
-- argument for merging rather than discarding is that both contribute.
-- Idempotent, so it is also a repair for any link the first run missed.
INSERT INTO public.work_authors (work_id, researcher_id, author_order)
SELECT DISTINCT iw.work_id, ir.researcher_id,
       CASE a.author_position WHEN 'first' THEN 1 WHEN 'last' THEN 3 ELSE 2 END
  FROM research_staging.imported_works iw
  JOIN research_staging.openalex_authorships a ON a.openalex_id = iw.openalex_id
  JOIN research_staging.imported_researchers ir ON ir.scholar_id = a.scholar_id
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- 3. Hong Kong is not a place
-- ---------------------------------------------------------------------
-- public.places holds China and Taiwan but no Hong Kong, so two imported
-- researchers got place_id = NULL and fell out of every continent and
-- region filter — present on the map, absent from the ways people browse
-- it. Seven of the eligible researchers are in Hong Kong, so this would
-- have recurred on every later import.
--
-- kind and parent_id are copied from Taiwan rather than typed, so this row
-- matches whatever convention the table already uses instead of asserting
-- one.
INSERT INTO public.places (kind, parent_id, name, slug, iso_code, latitude, longitude)
SELECT t.kind, t.parent_id, 'Hong Kong', 'hong-kong', 'HK', 22.3193, 114.1694
  FROM public.places t
 WHERE t.name = 'Taiwan'
   AND NOT EXISTS (SELECT 1 FROM public.places p WHERE lower(btrim(p.name)) = 'hong kong')
 LIMIT 1;

-- Same region as China, Japan and Taiwan.
INSERT INTO public.place_regions (place_id, region_id)
SELECT hk.id, pr.region_id
  FROM public.places hk
  JOIN public.places cn ON lower(btrim(cn.name)) = 'china'
  JOIN public.place_regions pr ON pr.place_id = cn.id
 WHERE lower(btrim(hk.name)) = 'hong kong'
ON CONFLICT DO NOTHING;

-- Link anybody the gap stranded, now and for any later import.
UPDATE public.researchers r
   SET place_id = p.id, updated_at = now()
  FROM public.places p
 WHERE r.place_id IS NULL
   AND lower(btrim(r.country)) = lower(btrim(p.name));

-- ---------------------------------------------------------------------
-- What the map now holds
-- ---------------------------------------------------------------------
SELECT
  (SELECT count(*) FROM public.researchers)                          AS researchers,
  (SELECT count(*) FROM public.researchers WHERE place_id IS NULL)    AS researchers_unplaced,
  (SELECT count(*) FROM public.works)                                 AS works,
  (SELECT count(*) FROM public.work_authors)                          AS authorship_links,
  (SELECT count(*) FROM research_staging.imported_works)              AS provenance_rows,
  (SELECT count(*) FROM research_staging.imported_works WHERE NOT is_primary) AS merged_versions;
