-- ===================================================================
-- PHASE A.1 — Taxonomy tables and relationships
--
-- Purely additive. No existing column is dropped or rewritten, and
-- nothing in the application reads these yet. Safe to run against
-- production; the site behaves identically afterwards.
--
-- Four orthogonal dimensions replace the current category/type/
-- risk_level/tags soup:
--   WHO      contributor_types   (organisations only, single)
--   WHAT     research_categories (broad discipline, many)
--   WHAT+    topics              (granular, hybrid, many)
--   HOW      activities          (many, one marked primary)
-- plus WHERE via places (A.2).
-- ===================================================================

-- Trigram indexes below need pg_trgm. Supabase may place extensions in the
-- `extensions` schema rather than public, so widen search_path first — that
-- way gin_trgm_ops resolves whether the extension is already installed there
-- or gets created here.
SET search_path = public, extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- ---------- Fixed lookups -------------------------------------------
-- TEXT slug primary keys: these lists are small, stable, and it makes
-- every query that touches them readable (activity_id = 'research').

CREATE TABLE IF NOT EXISTS public.contributor_types (
  id          TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  description TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

INSERT INTO public.contributor_types (id, label, description, sort_order) VALUES
  ('university',   'University / Academic Institution',            'Degree-granting academic institutions.', 1),
  ('institute',    'Research Institute / Lab / Center',            'Dedicated research bodies, including those inside universities.', 2),
  ('public',       'Government / Central Bank / Public Institution','Public sector bodies, regulators and central banks.', 3),
  ('nonprofit',    'Nonprofit / NGO',                              'Non-governmental and not-for-profit organisations.', 4),
  ('industry',     'Industry Research Organization',               'Company research arms and commercial labs.', 5)
ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, description = EXCLUDED.description, sort_order = EXCLUDED.sort_order;
-- Note: no 'individual_researcher'. Being a person IS the researchers
-- table; adding it here would create two sources of truth for one fact.

CREATE TABLE IF NOT EXISTS public.research_categories (
  id          TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  description TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

INSERT INTO public.research_categories (id, label, sort_order) VALUES
  ('computer-science',   'Computer Science & Engineering',                  1),
  ('cryptography',       'Cryptography, Privacy & Security',                2),
  ('economics',          'Economics & Monetary Systems',                    3),
  ('finance',            'Finance & Markets',                               4),
  ('law-policy',         'Law, Regulation & Policy',                        5),
  ('energy-mining',      'Energy, Mining & Environment',                    6),
  ('payments',           'Payments & Financial Infrastructure',             7),
  ('adoption-inclusion', 'Adoption, Development & Financial Inclusion',     8),
  ('social-behavioral',  'Social & Behavioral Research',                    9),
  ('education-workforce','Education & Workforce Development',              10)
ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, sort_order = EXCLUDED.sort_order;

-- Renamed from "risk_level" / "engagement stage". These are activities,
-- not a progression — an institution does several at once.
CREATE TABLE IF NOT EXISTS public.activities (
  id          TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  description TEXT,
  color       TEXT,               -- drives the map legend
  sort_order  INTEGER NOT NULL DEFAULT 0
);

INSERT INTO public.activities (id, label, description, color, sort_order) VALUES
  ('education',   'Education',   'Teaching: curricula, courses, training programmes.',                      '#a855f7', 1),
  ('research',    'Research',    'Producing knowledge: papers, studies, analysis.',                          '#38bdf8', 2),
  ('development', 'Development', 'Building: protocol work, software, tooling, standards.',                   '#22c55e', 3),
  ('adoption',    'Adoption',    'Real-world deployment: merchants, circular economies, policy, inclusion.', '#f59e0b', 4)
ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, description = EXCLUDED.description, color = EXCLUDED.color, sort_order = EXCLUDED.sort_order;

-- ---------- Topics: hybrid canonical + user-proposed -----------------
CREATE TABLE IF NOT EXISTS public.topics (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug           TEXT NOT NULL UNIQUE,          -- normalised; the case-insensitive key
  label          TEXT NOT NULL,
  description    TEXT,
  parent_id      UUID REFERENCES public.topics(id) ON DELETE SET NULL,
  -- Merging a duplicate into a canonical topic must not break existing
  -- links, so merged rows are kept and redirected rather than deleted.
  merged_into_id UUID REFERENCES public.topics(id) ON DELETE SET NULL,
  source         TEXT NOT NULL DEFAULT 'user_created'
                 CHECK (source IN ('canonical','user_created')),
  -- /submit is public, so proposed topics stay invisible until reviewed.
  status         TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('approved','pending','rejected','merged')),
  created_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (merged_into_id IS NULL OR merged_into_id <> id)
);

CREATE INDEX IF NOT EXISTS idx_topics_status ON public.topics(status);
CREATE INDEX IF NOT EXISTS idx_topics_parent ON public.topics(parent_id);
CREATE INDEX IF NOT EXISTS idx_topics_label_trgm ON public.topics USING gin (label gin_trgm_ops);

DROP TRIGGER IF EXISTS update_topics_updated_at ON public.topics;
CREATE TRIGGER update_topics_updated_at BEFORE UPDATE ON public.topics
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Alternate spellings that should resolve to the same topic.
CREATE TABLE IF NOT EXISTS public.topic_aliases (
  id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  topic_id UUID NOT NULL REFERENCES public.topics(id) ON DELETE CASCADE,
  alias    TEXT NOT NULL,
  slug     TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_topic_aliases_topic ON public.topic_aliases(topic_id);

-- Keep topic slugs normalised automatically, so "Bitcoin", "bitcoin" and
-- "  BITCOIN " all collide on insert rather than creating three rows.
CREATE OR REPLACE FUNCTION public.set_topic_slug()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.slug := public.slugify(NEW.label);
  IF NEW.slug IS NULL THEN RAISE EXCEPTION 'Topic label must contain letters or digits'; END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS set_topics_slug ON public.topics;
CREATE TRIGGER set_topics_slug BEFORE INSERT OR UPDATE OF label ON public.topics
  FOR EACH ROW EXECUTE FUNCTION public.set_topic_slug();

CREATE OR REPLACE FUNCTION public.set_alias_slug()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.slug := public.slugify(NEW.alias);
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS set_topic_aliases_slug ON public.topic_aliases;
CREATE TRIGGER set_topic_aliases_slug BEFORE INSERT OR UPDATE OF alias ON public.topic_aliases
  FOR EACH ROW EXECUTE FUNCTION public.set_alias_slug();

-- Follows merge chains, so callers never need to know a topic was merged.
CREATE OR REPLACE VIEW public.topics_resolved AS
  SELECT t.id AS requested_id,
         COALESCE(m.id, t.id)       AS topic_id,
         COALESCE(m.label, t.label) AS label,
         COALESCE(m.slug,  t.slug)  AS slug,
         COALESCE(m.status,t.status) AS status
    FROM public.topics t
    LEFT JOIN public.topics m ON m.id = t.merged_into_id;

-- ---------- Join tables: the actual relational fix -------------------
CREATE TABLE IF NOT EXISTS public.entity_categories (
  entity_id   TEXT NOT NULL REFERENCES public.entities(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES public.research_categories(id) ON DELETE RESTRICT,
  PRIMARY KEY (entity_id, category_id)
);
CREATE TABLE IF NOT EXISTS public.researcher_categories (
  researcher_id UUID NOT NULL REFERENCES public.researchers(id) ON DELETE CASCADE,
  category_id   TEXT NOT NULL REFERENCES public.research_categories(id) ON DELETE RESTRICT,
  PRIMARY KEY (researcher_id, category_id)
);

CREATE TABLE IF NOT EXISTS public.entity_topics (
  entity_id TEXT NOT NULL REFERENCES public.entities(id) ON DELETE CASCADE,
  topic_id  UUID NOT NULL REFERENCES public.topics(id) ON DELETE CASCADE,
  PRIMARY KEY (entity_id, topic_id)
);
CREATE TABLE IF NOT EXISTS public.researcher_topics (
  researcher_id UUID NOT NULL REFERENCES public.researchers(id) ON DELETE CASCADE,
  topic_id      UUID NOT NULL REFERENCES public.topics(id) ON DELETE CASCADE,
  PRIMARY KEY (researcher_id, topic_id)
);

-- Activities are many-to-many, but exactly one may be primary: the map
-- needs a single colour per pin when no filter is applied. Filtering
-- matches ANY activity, so a contributor appears under each of theirs.
CREATE TABLE IF NOT EXISTS public.entity_activities (
  entity_id   TEXT NOT NULL REFERENCES public.entities(id) ON DELETE CASCADE,
  activity_id TEXT NOT NULL REFERENCES public.activities(id) ON DELETE RESTRICT,
  is_primary  BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (entity_id, activity_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_entity_one_primary_activity
  ON public.entity_activities(entity_id) WHERE is_primary;

CREATE TABLE IF NOT EXISTS public.researcher_activities (
  researcher_id UUID NOT NULL REFERENCES public.researchers(id) ON DELETE CASCADE,
  activity_id   TEXT NOT NULL REFERENCES public.activities(id) ON DELETE RESTRICT,
  is_primary    BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (researcher_id, activity_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_researcher_one_primary_activity
  ON public.researcher_activities(researcher_id) WHERE is_primary;

-- ---------- Affiliations: person <-> organisation --------------------
-- Replaces researchers.current_affiliation (free text) and
-- researchers.entity_id (a pointer with NO foreign key — which is exactly
-- how a UUID-shaped placeholder came to reference a row that never existed).
CREATE TABLE IF NOT EXISTS public.affiliations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  researcher_id UUID NOT NULL REFERENCES public.researchers(id) ON DELETE CASCADE,
  entity_id     TEXT NOT NULL REFERENCES public.entities(id)    ON DELETE CASCADE,
  role          TEXT,
  started_on    DATE,
  ended_on      DATE,                    -- NULL = current
  is_primary    BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (researcher_id, entity_id, started_on),
  CHECK (ended_on IS NULL OR started_on IS NULL OR ended_on >= started_on)
);
CREATE INDEX IF NOT EXISTS idx_affiliations_researcher ON public.affiliations(researcher_id);
CREATE INDEX IF NOT EXISTS idx_affiliations_entity     ON public.affiliations(entity_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_primary_affiliation
  ON public.affiliations(researcher_id) WHERE is_primary;

-- ---------- New columns on existing tables ---------------------------
ALTER TABLE public.entities ADD COLUMN IF NOT EXISTS contributor_type_id TEXT REFERENCES public.contributor_types(id);
ALTER TABLE public.entities ADD COLUMN IF NOT EXISTS address_line  TEXT;
ALTER TABLE public.entities ADD COLUMN IF NOT EXISTS city          TEXT;
ALTER TABLE public.entities ADD COLUMN IF NOT EXISTS state_region  TEXT;
ALTER TABLE public.entities ADD COLUMN IF NOT EXISTS postal_code   TEXT;
ALTER TABLE public.entities ADD COLUMN IF NOT EXISTS needs_review  BOOLEAN NOT NULL DEFAULT FALSE;

-- Deliberately NO street address or postal code on researchers: this is a
-- public map fed by an open form, and publishing where an individual lives
-- is a privacy problem. People are placed at their institution, falling
-- back to city, then country.
ALTER TABLE public.researchers ADD COLUMN IF NOT EXISTS description  TEXT;
ALTER TABLE public.researchers ADD COLUMN IF NOT EXISTS needs_review BOOLEAN NOT NULL DEFAULT FALSE;

-- ---------- RLS and grants -------------------------------------------
-- Lookups are public reference data: readable by anyone, writable by admins.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'contributor_types','research_categories','activities',
    'entity_categories','researcher_categories',
    'entity_topics','researcher_topics',
    'entity_activities','researcher_activities',
    'affiliations','topic_aliases'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "Public read %1$s" ON public.%1$I', t);
    EXECUTE format('CREATE POLICY "Public read %1$s" ON public.%1$I FOR SELECT USING (true)', t);
    EXECUTE format('DROP POLICY IF EXISTS "Admin write %1$s" ON public.%1$I', t);
    EXECUTE format('CREATE POLICY "Admin write %1$s" ON public.%1$I FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())', t);
    EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated', t);
    EXECUTE format('GRANT INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
  END LOOP;
END $$;

-- Topics need a narrower read policy: pending submissions must not leak
-- into the public taxonomy before an admin has seen them.
ALTER TABLE public.topics ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read approved topics" ON public.topics;
CREATE POLICY "Public read approved topics" ON public.topics
  FOR SELECT USING (status = 'approved' OR public.is_admin());
DROP POLICY IF EXISTS "Admin write topics" ON public.topics;
CREATE POLICY "Admin write topics" ON public.topics
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
GRANT SELECT ON public.topics TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.topics TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ---------------------------------------------
SELECT 'contributor_types' AS t, count(*) FROM public.contributor_types
UNION ALL SELECT 'research_categories', count(*) FROM public.research_categories
UNION ALL SELECT 'activities',          count(*) FROM public.activities
UNION ALL SELECT 'topics',              count(*) FROM public.topics
UNION ALL SELECT 'affiliations',        count(*) FROM public.affiliations;

SELECT 'foreign keys created' AS check, conrelid::regclass::text AS on_table, conname
  FROM pg_constraint
 WHERE contype = 'f'
   AND connamespace = 'public'::regnamespace
   AND conrelid::regclass::text IN (
     'entity_categories','researcher_categories','entity_topics','researcher_topics',
     'entity_activities','researcher_activities','affiliations','entities','topics','topic_aliases')
 ORDER BY on_table, conname;
