-- ===================================================================
-- PHASE H.3 — The data-model items from the DCI feedback (backlog §C).
--
-- Requires H.1. Independent of H.2 except where noted.
--
-- Status of the backlog items when this file was written:
--   C1 multi-department institutions ....... built here
--   C2 secondary activity field ............ ALREADY EXISTS
--        public.activities + public.entity_activities landed in
--        phase-a-1-taxonomy.sql. Nothing to do; §7 only seeds the
--        Education row if it is missing.
--   C3 education in scope .................. scope flag built here,
--        but the *decision* is Decision 1 on the committee call
--   C4 gaps surfaced on the map ............ built here
--   C5 seeking-collaborators flag .......... built here
--   C6 new-submission tag .................. built here (derived, no column)
--   C7 upvoting ............................ phase-h-2
--   C8 peer-reviewed vs independent ........ phase-h-2 (works.review_status)
--   A11 define "duplicate" ................. built here
-- ===================================================================
SET search_path = public, extensions;

-- ---------- C1. Departments within an institution ----------------------
-- A university is one organisation with many labs, centres and departments.
-- Modelled as self-reference rather than as separate unrelated rows, so a
-- department can carry its own pin, topics and researchers while still
-- rolling up to the parent for counts and filters.
ALTER TABLE public.entities
  ADD COLUMN IF NOT EXISTS parent_entity_id TEXT REFERENCES public.entities(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS unit_kind TEXT
      CHECK (unit_kind IS NULL OR unit_kind IN ('department','lab','centre','institute','programme','office'));

CREATE INDEX IF NOT EXISTS idx_entities_parent ON public.entities(parent_entity_id);

-- No cycles, and no parent that is itself a child — one level of nesting is
-- what the map can render honestly, and deeper trees invite an org chart
-- nobody asked for.
CREATE OR REPLACE FUNCTION public.guard_entity_parent()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE grandparent TEXT;
BEGIN
  IF NEW.parent_entity_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.parent_entity_id = NEW.id THEN
    RAISE EXCEPTION 'An organisation cannot be its own parent';
  END IF;
  SELECT parent_entity_id INTO grandparent FROM public.entities WHERE id = NEW.parent_entity_id;
  IF grandparent IS NOT NULL THEN
    RAISE EXCEPTION 'Only one level of nesting: % already has a parent', NEW.parent_entity_id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.entities WHERE parent_entity_id = NEW.id) THEN
    RAISE EXCEPTION 'This organisation already has children and cannot become a child itself';
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS guard_entities_parent ON public.entities;
CREATE TRIGGER guard_entities_parent BEFORE INSERT OR UPDATE ON public.entities
  FOR EACH ROW EXECUTE FUNCTION public.guard_entity_parent();

-- Counts that roll a parent and its units together, so "Stanford" reports
-- the whole university without double-counting the pins.
CREATE OR REPLACE VIEW public.entity_rollup AS
  SELECT p.id                          AS entity_id,
         p.name,
         p.slug,
         count(c.id)::INT              AS unit_count,
         count(DISTINCT a.researcher_id)::INT AS researcher_count
    FROM public.entities p
    LEFT JOIN public.entities c ON c.parent_entity_id = p.id
    LEFT JOIN public.affiliations a ON a.entity_id IN (p.id, c.id)
   WHERE p.parent_entity_id IS NULL
   GROUP BY p.id, p.name, p.slug;

GRANT SELECT ON public.entity_rollup TO anon, authenticated;

-- ---------- C3. Education in scope -------------------------------------
-- The flag exists so the map *can* express it. Whether education is in
-- scope at all is Decision 1 for the committee; until that lands, the
-- default is FALSE and nothing renders.
ALTER TABLE public.entities
  ADD COLUMN IF NOT EXISTS offers_education BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS education_note   TEXT CHECK (char_length(education_note) <= 500);

COMMENT ON COLUMN public.entities.offers_education IS
  'C3: teaching/curriculum presence. Scope decision pending — see Decision 1.';

-- ---------- C5. Seeking collaborators ----------------------------------
-- Opt-in, expiring, and never inferred. An open call that silently persists
-- for three years is worse than none, so it carries an explicit end date.
ALTER TABLE public.entities
  ADD COLUMN IF NOT EXISTS seeking_collaborators BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS seeking_note    TEXT CHECK (char_length(seeking_note) <= 500),
  ADD COLUMN IF NOT EXISTS seeking_until   DATE;

ALTER TABLE public.researchers
  ADD COLUMN IF NOT EXISTS seeking_collaborators BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS seeking_note    TEXT CHECK (char_length(seeking_note) <= 500),
  ADD COLUMN IF NOT EXISTS seeking_until   DATE;

CREATE OR REPLACE VIEW public.open_collaborations AS
  SELECT 'entity'::TEXT AS kind, id::TEXT AS id, slug, name, seeking_note, seeking_until
    FROM public.entities
   WHERE seeking_collaborators AND (seeking_until IS NULL OR seeking_until >= CURRENT_DATE)
  UNION ALL
  SELECT 'researcher', id::TEXT, slug, name, seeking_note, seeking_until
    FROM public.researchers
   WHERE seeking_collaborators AND (seeking_until IS NULL OR seeking_until >= CURRENT_DATE);

GRANT SELECT ON public.open_collaborations TO anon, authenticated;

-- ---------- C6. New-submission tag -------------------------------------
-- Derived, not stored. A column would need a job to clear it and would go
-- stale the first time that job failed.
CREATE OR REPLACE FUNCTION public.is_recently_added(p_created TIMESTAMPTZ)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT p_created > NOW() - INTERVAL '90 days';
$$;

CREATE OR REPLACE VIEW public.recently_added AS
  SELECT 'entity'::TEXT AS kind, id::TEXT AS id, slug, name, created_at
    FROM public.entities     WHERE public.is_recently_added(created_at)
  UNION ALL
  SELECT 'researcher', id::TEXT, slug, name, created_at
    FROM public.researchers  WHERE public.is_recently_added(created_at);

GRANT SELECT ON public.recently_added TO anon, authenticated;

-- ---------- A11. What counts as a duplicate ----------------------------
-- The decline ground existed with no definition. Defined here as: the same
-- work product, by the same contributors, already on the map. Same person
-- at two institutions is NOT a duplicate — that is an affiliation.
ALTER TABLE public.entities
  ADD COLUMN IF NOT EXISTS duplicate_of_id TEXT REFERENCES public.entities(id) ON DELETE SET NULL;
ALTER TABLE public.researchers
  ADD COLUMN IF NOT EXISTS duplicate_of_id UUID REFERENCES public.researchers(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.entities.duplicate_of_id IS
  'A11: points at the canonical record. A duplicate is the same work product by the same contributors, not merely a similar name.';

-- Candidate pairs for a human to judge. Name similarity alone is a hint,
-- never a decision — "Bitcoin Research Institute" exists more than once in
-- the world and both are real.
CREATE OR REPLACE VIEW public.duplicate_candidates AS
  SELECT a.id AS id_a, a.name AS name_a, b.id AS id_b, b.name AS name_b,
         similarity(a.name, b.name) AS name_similarity,
         (a.country = b.country)    AS same_country
    FROM public.entities a
    JOIN public.entities b
      ON a.id < b.id
     AND a.duplicate_of_id IS NULL AND b.duplicate_of_id IS NULL
     AND similarity(a.name, b.name) > 0.55
   ORDER BY similarity(a.name, b.name) DESC;

REVOKE ALL ON public.duplicate_candidates FROM PUBLIC, anon;

-- ---------- C4. Coverage gaps ------------------------------------------
-- "An empty area of the globe is information." This turns that line from
-- the proposal into something queryable: every region crossed with every
-- top-level topic, and what is missing at the intersection.
CREATE OR REPLACE FUNCTION public.coverage_gaps()
RETURNS TABLE (
  region_name   TEXT,
  topic_label   TEXT,
  entity_count  INT,
  researcher_count INT,
  is_gap        BOOLEAN
) LANGUAGE sql STABLE SET search_path = public, extensions AS $$
  WITH RECURSIVE
  -- Climb every approved topic to its top-level ancestor. The grid is built
  -- from root topics, but records are tagged with whatever depth the
  -- taxonomy has — without this rollup a record filed under a child topic
  -- counts towards nothing and its region reads as empty.
  topic_climb AS (
    SELECT t.id AS topic_id, t.id AS node_id, t.parent_id
      FROM public.topics t
     WHERE t.status = 'approved'
    UNION ALL
    SELECT tc.topic_id, pt.id, pt.parent_id
      FROM topic_climb tc
      JOIN public.topics pt ON pt.id = tc.parent_id
  ),
  topic_root AS (
    SELECT topic_id, node_id AS root_id FROM topic_climb WHERE parent_id IS NULL
  ),
  top_topics AS (
    SELECT id, label FROM public.topics WHERE parent_id IS NULL AND status = 'approved'
  ),
  regions AS (
    SELECT id, name, slug FROM public.places WHERE kind IN ('region','continent')
  ),
  -- The join that was missing. Records carry a COUNTRY in place_id, while a
  -- row of this report is a region or a continent, so the two never meet
  -- directly. place_ids_for() already resolves either one to its member
  -- countries — via the membership table for a region, via the tree for a
  -- continent — so it is reused here rather than re-deriving the hierarchy.
  region_places AS (
    SELECT r.id AS region_id, pi.id AS place_id
      FROM regions r
      CROSS JOIN LATERAL public.place_ids_for(r.slug) pi
  ),
  grid AS (
    SELECT r.id AS region_id, r.name AS region_name,
           t.id AS topic_id, t.label AS topic_label
      FROM regions r CROSS JOIN top_topics t
  ),
  ent AS (
    SELECT rp.region_id, tr.root_id AS topic_id, count(DISTINCT e.id)::INT AS n
      FROM region_places rp
      JOIN public.entities e       ON e.place_id = rp.place_id
                                  AND e.duplicate_of_id IS NULL
      JOIN public.entity_topics et ON et.entity_id = e.id
      JOIN topic_root tr           ON tr.topic_id = et.topic_id
     GROUP BY rp.region_id, tr.root_id
  ),
  res AS (
    SELECT rp.region_id, tr.root_id AS topic_id, count(DISTINCT rr.id)::INT AS n
      FROM region_places rp
      JOIN public.researchers rr       ON rr.place_id = rp.place_id
                                      AND rr.duplicate_of_id IS NULL
      JOIN public.researcher_topics rt ON rt.researcher_id = rr.id
      JOIN topic_root tr               ON tr.topic_id = rt.topic_id
     GROUP BY rp.region_id, tr.root_id
  )
  SELECT g.region_name,
         g.topic_label,
         COALESCE(ent.n,0),
         COALESCE(res.n,0),
         (COALESCE(ent.n,0) + COALESCE(res.n,0)) = 0
    FROM grid g
    LEFT JOIN ent ON ent.region_id = g.region_id AND ent.topic_id = g.topic_id
    LEFT JOIN res ON res.region_id = g.region_id AND res.topic_id = g.topic_id
   ORDER BY (COALESCE(ent.n,0) + COALESCE(res.n,0)) ASC, g.region_name, g.topic_label;
$$;

GRANT EXECUTE ON FUNCTION public.coverage_gaps() TO anon, authenticated;

-- Headline figure for the Global South share the proposal commits to (≥35%).
CREATE OR REPLACE VIEW public.coverage_summary AS
  SELECT count(*)::INT AS total_entities,
         count(*) FILTER (WHERE country IS NOT NULL AND country <> '')::INT AS with_country,
         count(DISTINCT country)::INT AS countries_represented
    FROM public.entities
   WHERE duplicate_of_id IS NULL;

GRANT SELECT ON public.coverage_summary TO anon, authenticated;

-- ---------- C2 (already built) — seed the Education activity only ------
-- activities has no slug column: its primary key IS the slug ('education',
-- 'research', 'development', 'adoption'), and phase-a-1 already seeds all
-- four. This is kept only so the row is guaranteed present on a database
-- that somehow predates that seed, and it is written to match phase-a-1's
-- shape exactly so the two cannot drift.
INSERT INTO public.activities (id, label, description, color, sort_order)
VALUES ('education', 'Education',
        'Teaching: curricula, courses, training programmes.', '#a855f7', 1)
ON CONFLICT (id) DO NOTHING;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ------------------------------------------------
SELECT 'parent column exists' AS check,
       EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema='public' AND table_name='entities'
                  AND column_name='parent_entity_id') AS should_be_true;

SELECT 'no self-parent rows' AS check,
       NOT EXISTS (SELECT 1 FROM public.entities WHERE parent_entity_id = id) AS should_be_true;

SELECT 'no two-level nesting' AS check,
       NOT EXISTS (
         SELECT 1 FROM public.entities c
          JOIN public.entities p ON p.id = c.parent_entity_id
         WHERE p.parent_entity_id IS NOT NULL) AS should_be_true;

SELECT 'coverage gaps returns rows' AS check, count(*) FROM public.coverage_gaps();

SELECT 'gap count by region' AS check, region_name, count(*) FILTER (WHERE is_gap) AS gaps
  FROM public.coverage_gaps() GROUP BY region_name ORDER BY gaps DESC LIMIT 10;
