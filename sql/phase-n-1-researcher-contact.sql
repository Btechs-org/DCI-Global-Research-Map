-- Phase N.1 — contact details, with provenance and a way to say no.
--
-- No researcher email addresses were collected and none could have been.
-- Google Scholar publishes the email DOMAIN only — "Verified email at
-- bath.ac.uk" — precisely so addresses cannot be harvested, and OpenAlex
-- carries no author contact details at all. What exists for all 109
-- imported researchers is a domain, a Scholar profile, an OpenAlex author
-- id, an institution, and for 103 of them an ORCID record.
--
-- Two things this schema refuses to do.
--
-- It does not derive addresses from domains. firstname.lastname@uni.lu is
-- a guess; universities use several conventions and bulk mail to guessed
-- addresses is spam that burns the sending domain.
--
-- It does not treat a found address as a licence to write. These are
-- mostly EU, UK and Australian academics, so a work address is personal
-- data: do_not_contact and contacted_at exist so that a decision to stop,
-- or a record of having already written, survives the next import.

CREATE TABLE IF NOT EXISTS research_staging.researcher_contact (
  id            bigserial PRIMARY KEY,
  scholar_id    text NOT NULL
                  REFERENCES research_staging.scholar_researchers(scholar_id) ON DELETE CASCADE,
  email         text NOT NULL,

  -- Where it came from. An address with no source is an address nobody can
  -- check, which is the same thing as a guess.
  source_kind   text NOT NULL CHECK (source_kind IN (
                  'paper_pdf',       -- printed in the paper itself
                  'paper_landing',   -- on the publisher or repository page
                  'orcid',           -- the researcher chose to publish it
                  'manual')),        -- somebody looked it up and typed it
  source_url    text,
  -- The surrounding text, so a human can see the address in context rather
  -- than trusting a regex. An extraction with no snippet is not evidence.
  evidence_snippet text,

  /* Why this address is believed to be THIS researcher's. A paper lists
     every author's address and often the journal's; proximity to the name
     or a local part that matches it is the only thing distinguishing the
     right one. */
  match_basis   text CHECK (match_basis IN (
                  'local_part_matches_name', 'adjacent_to_name',
                  'sole_address_in_paper', 'unverified')),
  confidence    numeric CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),

  -- Set by a person who checked. Nothing automated may write this.
  verified_at   timestamptz,
  verified_by   text,

  -- Outreach state. Honouring a request to stop is the whole reason this
  -- column exists before any mail is sent rather than after.
  do_not_contact boolean NOT NULL DEFAULT false,
  contacted_at   timestamptz,
  contact_note   text,

  found_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scholar_id, email)
);

CREATE INDEX IF NOT EXISTS researcher_contact_scholar_idx
  ON research_staging.researcher_contact (scholar_id);
CREATE INDEX IF NOT EXISTS researcher_contact_dnc_idx
  ON research_staging.researcher_contact (do_not_contact) WHERE do_not_contact;

COMMENT ON TABLE research_staging.researcher_contact IS
  'Researcher email addresses found in published sources, each with the URL it came from and the text around it. Staging only: never exposed publicly, and never a licence to send — do_not_contact and contacted_at are here so that consent and history outlive any single campaign.';

-- ---------------------------------------------------------------------
-- The worksheet: everything needed to reach somebody, without an address
-- ---------------------------------------------------------------------
-- Usable today, for all 109, with nothing fetched and nothing scraped. A
-- person opens the ORCID record or the Scholar profile, finds the address
-- the researcher chose to publish, and writes to them.
CREATE OR REPLACE VIEW research_staging.researcher_contact_worksheet AS
SELECT
  pr.name,
  pr.slug                                   AS map_slug,
  pr.current_affiliation                    AS institution,
  pr.city,
  pr.country,
  sr.email_domain,
  sr.orcid,
  sr.scholar_profile_url,
  sr.openalex_author_id,
  sr.in_scope_works,
  sr.latest_in_scope_year,

  /* One of their papers, most cited first, with somewhere to read it. A
     published paper prints the corresponding author's address; this is the
     route that works when ORCID is empty. */
  (SELECT COALESCE(e.landing_page_url, e.pdf_url)
     FROM research_staging.openalex_authorships a
     JOIN research_staging.openalex_works w USING (openalex_id)
     LEFT JOIN research_staging.work_evidence e USING (openalex_id)
    WHERE a.scholar_id = sr.scholar_id
      AND COALESCE(e.landing_page_url, e.pdf_url) IS NOT NULL
    ORDER BY w.cited_by_count DESC NULLS LAST
    LIMIT 1)                                AS a_paper_to_read,

  (SELECT count(*) FROM public.work_authors wa
     JOIN public.works w ON w.id = wa.work_id AND w.visibility = 'public'
    WHERE wa.researcher_id = pr.id)         AS public_works_on_map,

  -- Any address already found, and whether anybody checked it.
  (SELECT c.email FROM research_staging.researcher_contact c
    WHERE c.scholar_id = sr.scholar_id AND NOT c.do_not_contact
    ORDER BY c.verified_at NULLS LAST, c.confidence DESC NULLS LAST
    LIMIT 1)                                AS best_email,
  (SELECT c.verified_at IS NOT NULL FROM research_staging.researcher_contact c
    WHERE c.scholar_id = sr.scholar_id AND NOT c.do_not_contact
    ORDER BY c.verified_at NULLS LAST, c.confidence DESC NULLS LAST
    LIMIT 1)                                AS email_verified,
  EXISTS (SELECT 1 FROM research_staging.researcher_contact c
           WHERE c.scholar_id = sr.scholar_id AND c.do_not_contact) AS do_not_contact,
  (SELECT max(c.contacted_at) FROM research_staging.researcher_contact c
    WHERE c.scholar_id = sr.scholar_id)     AS last_contacted,

  sr.scholar_id
  FROM research_staging.imported_researchers ir
  JOIN research_staging.scholar_researchers sr USING (scholar_id)
  JOIN public.researchers pr ON pr.id = ir.researcher_id
 ORDER BY sr.in_scope_works DESC NULLS LAST, pr.name;

COMMENT ON VIEW research_staging.researcher_contact_worksheet IS
  'One row per researcher on the map with every route to reaching them that does not require guessing: ORCID, Scholar profile, institution, and a link to one of their papers. email_domain is a domain, not an address, and must not be turned into one.';

SELECT count(*) AS researchers,
       count(orcid) AS with_orcid,
       count(a_paper_to_read) AS with_a_readable_paper,
       count(best_email) AS with_an_address_already
  FROM research_staging.researcher_contact_worksheet;
