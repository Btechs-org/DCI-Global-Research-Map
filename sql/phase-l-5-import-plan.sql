-- Phase L.5 — the import plan, as something you can read before it runs.
--
-- Nothing here imports anything. It records what an import would do and
-- what it did, which are two different tables and one view.
--
-- Three facts about public.works shape all of this, and two of them are
-- not obvious until an insert fails:
--
--   works_doi_key        UNIQUE (doi)                 -- raw, not lowered
--   idx_works_title_key  UNIQUE (lower(btrim(title))) -- titles are unique
--   work_authors_pkey    PRIMARY KEY (work_id, researcher_id)
--
-- The title index is the awkward one. The candidate set holds 1,285 works
-- under 1,219 distinct titles: 66 collisions, and every one of the 1,196
-- DOIs is distinct. So these are not duplicate records of one paper —
-- they are different DOIs for the same title. A preprint and its published
-- version. "SoK: Security and Privacy of Blockchain Interoperability" and
-- its [Extended Version]. The same CBDC survey posted to three venues.
--
-- OpenAlex is right to hold them separately and public.works cannot, so
-- the import has to choose a canonical version. The choice is made here,
-- in a view, where it can be read and argued with before it is executed.

-- ---------------------------------------------------------------------
-- Provenance
-- ---------------------------------------------------------------------
-- Written as the import runs. Without it, taking a category off the map
-- after an import would leave its works live with nothing to identify
-- them by — the rollback story stops at the import boundary unless the
-- boundary records what crossed it.
CREATE TABLE IF NOT EXISTS research_staging.imported_works (
  openalex_id         text PRIMARY KEY,
  work_id             uuid NOT NULL REFERENCES public.works(id) ON DELETE CASCADE,
  -- The classification AT THE MOMENT OF IMPORT. Deliberately a copy, not a
  -- join: if the rules change later, this still answers "why is this on the
  -- map", which is the question a rollback asks.
  scope_kind_at_import text NOT NULL,
  -- false for a version merged into another row's work. Those rows are
  -- recorded rather than discarded, so a merge is visible and a later
  -- decision to split them has something to work from.
  is_primary          boolean NOT NULL DEFAULT true,
  imported_at         timestamptz NOT NULL DEFAULT now(),
  note                text
);

CREATE INDEX IF NOT EXISTS imported_works_work_idx
  ON research_staging.imported_works (work_id);
CREATE INDEX IF NOT EXISTS imported_works_kind_idx
  ON research_staging.imported_works (scope_kind_at_import);

COMMENT ON TABLE research_staging.imported_works IS
  'Which staging work became which public.works row. ON DELETE CASCADE because if the work is removed from the map this record describes nothing; the staging row survives either way and can be re-imported.';

CREATE TABLE IF NOT EXISTS research_staging.imported_researchers (
  scholar_id    text PRIMARY KEY
                  REFERENCES research_staging.scholar_researchers(scholar_id) ON DELETE CASCADE,
  researcher_id uuid NOT NULL REFERENCES public.researchers(id) ON DELETE CASCADE,
  imported_at   timestamptz NOT NULL DEFAULT now(),
  note          text
);

COMMENT ON TABLE research_staging.imported_researchers IS
  'Which workbook researcher became which public.researchers row. Also how a second import run knows not to create the person again, since names are not unique enough to rely on.';

-- ---------------------------------------------------------------------
-- The plan
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW research_staging.work_import_plan AS
WITH ranked AS (
  SELECT c.openalex_id, c.title, c.doi, c.publication_year, c.venue,
         c.cited_by_count, c.scope_kind, c.scope_confidence, c.scope_evidence,
         lower(btrim(c.title)) AS norm_title,
         /* Which version of a repeated title is the one to keep.
            Most-cited first, because that is the version the literature
            actually refers to. Then a DOI over no DOI, since a record with
            a DOI is citable. Then the earliest year, which is the original
            rather than a reposting. openalex_id last, only so the order is
            total and the plan does not change between reads. */
         row_number() OVER (
           PARTITION BY lower(btrim(c.title))
           ORDER BY c.cited_by_count DESC NULLS LAST,
                    (c.doi IS NOT NULL) DESC,
                    c.publication_year ASC NULLS LAST,
                    c.openalex_id
         ) AS version_rank,
         count(*) OVER (PARTITION BY lower(btrim(c.title))) AS versions
    FROM research_staging.map_candidates c
)
SELECT r.openalex_id,
       r.title,
       r.doi,
       r.publication_year,
       r.venue,
       r.cited_by_count,
       r.scope_kind,
       r.scope_confidence,
       r.scope_evidence,
       r.versions,
       r.version_rank,
       existing.id AS existing_work_id,
       done.work_id AS already_imported_as,

       /* How many of this work's authors are workbook researchers who are
          both eligible and placeable. A work with none of them would land
          on the map attached to nobody: works are reached through their
          authors, so it would be unreachable. */
       (SELECT count(*)
          FROM research_staging.openalex_authorships a
          JOIN research_staging.researcher_import_preview p USING (scholar_id)
         WHERE a.openalex_id = r.openalex_id
           AND p.ready_to_import) AS authors_ready,

       CASE
         WHEN done.work_id IS NOT NULL      THEN 'already_imported'
         WHEN existing.id  IS NOT NULL      THEN 'link_to_existing'
         WHEN r.version_rank > 1            THEN 'merge_into_primary'
         WHEN (SELECT count(*)
                 FROM research_staging.openalex_authorships a
                 JOIN research_staging.researcher_import_preview p USING (scholar_id)
                WHERE a.openalex_id = r.openalex_id
                  AND p.ready_to_import) = 0 THEN 'no_author_on_map'
         ELSE 'insert'
       END AS action
  FROM ranked r
  /* LATERAL with a LIMIT: a candidate can match a live work by title AND
     by DOI, and if those are two different rows a plain join would emit
     the candidate twice and the plan would double-count. */
  LEFT JOIN LATERAL (
    SELECT w.id
      FROM public.works w
     WHERE lower(btrim(w.title)) = r.norm_title
        OR (r.doi IS NOT NULL AND lower(btrim(w.doi)) = lower(btrim(r.doi)))
     ORDER BY (lower(btrim(w.title)) = r.norm_title) DESC
     LIMIT 1
  ) existing ON true
  LEFT JOIN research_staging.imported_works done ON done.openalex_id = r.openalex_id;

COMMENT ON VIEW research_staging.work_import_plan IS
  'One row per map candidate and what an import would do with it. Read this before importing: SELECT action, count(*) FROM research_staging.work_import_plan GROUP BY 1. insert and link_to_existing change the map; merge_into_primary, no_author_on_map and already_imported do not.';
