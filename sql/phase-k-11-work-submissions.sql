-- Phase K.11 — let contributors submit publications.
--
-- submission_type has only ever allowed 'entity' and 'researcher', so the
-- one thing a research map is most obviously for — adding a paper — could
-- not be contributed at all. The brief lists research publications as a
-- submission type.
--
-- STATUS: applied in full.

-- ---------------------------------------------------------------------
-- Applied
-- ---------------------------------------------------------------------
ALTER TABLE public.submissions
  ADD COLUMN IF NOT EXISTS work_doi          text,
  ADD COLUMN IF NOT EXISTS work_url          text,
  ADD COLUMN IF NOT EXISTS work_venue        text,
  ADD COLUMN IF NOT EXISTS work_published_on date,
  ADD COLUMN IF NOT EXISTS work_author_ids   uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS work_author_names text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS published_work_id uuid REFERENCES public.works(id);

-- NOT VALID: these only need to hold for new rows. Validating against the
-- existing table would scan it to check columns that are null on every
-- row, which is work to prove something already true.
ALTER TABLE public.submissions
  ADD CONSTRAINT submissions_work_doi_check   CHECK (char_length(work_doi) <= 200)   NOT VALID,
  ADD CONSTRAINT submissions_work_url_check   CHECK (char_length(work_url) <= 500)   NOT VALID,
  ADD CONSTRAINT submissions_work_venue_check CHECK (char_length(work_venue) <= 300) NOT VALID;

COMMENT ON COLUMN public.submissions.work_author_ids IS
  'Researchers already on the map who authored this paper. work_authors.researcher_id is NOT NULL, so a paper can only credit people who already exist as researchers — an author who is not on the map has to be submitted as a researcher first.';
COMMENT ON COLUMN public.submissions.work_author_names IS
  'Authors the contributor typed because they are not on the map yet. Held as plain names for a reviewer to resolve — either by matching an existing researcher or by adding one — before the paper is published. work_authors cannot hold them: researcher_id is NOT NULL.';
COMMENT ON COLUMN public.submissions.published_work_id IS
  'Set when an approved work submission is published into public.works. Mirrors published_entity_id and published_researcher_id.';

-- ---------------------------------------------------------------------
-- The type constraint
-- ---------------------------------------------------------------------
-- A CHECK cannot be altered in place, so the old one is dropped and
-- replaced. Both statements run together, leaving no window in which the
-- table is unconstrained.
--
-- Until this ran, every work submission was refused by the old constraint
-- regardless of what the form or the server did.
ALTER TABLE public.submissions DROP CONSTRAINT submissions_submission_type_check;
ALTER TABLE public.submissions ADD CONSTRAINT submissions_submission_type_check
  CHECK (submission_type = ANY (ARRAY['entity'::text, 'researcher'::text, 'work'::text]));
