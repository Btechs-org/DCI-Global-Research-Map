-- Phase N.2 — record WHY an address is believed, not just how much.
--
-- The first extractor scored almost every address 0.6 with the basis
-- "adjacent_to_name", so an obvious match and a coincidence were
-- indistinguishable. The scorer has been replaced (see
-- script/lib/email-attribution.ts); this makes room for what it reports.
--
-- signals holds the breakdown: how the address decomposes against the name
-- ("j+k+liu"), which name tokens were found whole, what was left
-- unexplained, whether the domain is the one Google Scholar verified, and
-- whether fuzzy matching decided it. A reviewer checking a row should be
-- able to see the reasoning without re-running anything.
--
-- The table is empty — only dry runs were made — so replacing the CHECK
-- touches no data.

ALTER TABLE research_staging.researcher_contact
  ADD COLUMN IF NOT EXISTS signals jsonb;

ALTER TABLE research_staging.researcher_contact
  DROP CONSTRAINT IF EXISTS researcher_contact_match_basis_check;

ALTER TABLE research_staging.researcher_contact
  ADD CONSTRAINT researcher_contact_match_basis_check
  CHECK (match_basis IN (
    'full_name_in_address',  -- two or more whole name tokens: arthur.gervais
    'name_and_initials',     -- one whole token, rest explained: jkliu, cperez
    'single_name_token',     -- just a first name or a surname: ittay, liu
    'name_with_residue',     -- a name token plus unexplained letters
    'fuzzy_name',            -- a near-match on a long token decided it
    'initials_only',         -- nothing but initials: hqm
    'template_in_paper',     -- built from "firstname.lastname@…" in the paper
    'manual',                -- typed in by a person
    -- retained so rows from the first extractor, had there been any, stay valid
    'local_part_matches_name', 'adjacent_to_name', 'sole_address_in_paper', 'unverified'
  ));

COMMENT ON COLUMN research_staging.researcher_contact.signals IS
  'How the scorer reached its confidence: decomposition of the local part against the name, whole tokens matched, unexplained residue, whether the domain is Scholar-verified, whether the name was adjacent, whether fuzzy matching decided it.';

COMMENT ON COLUMN research_staging.researcher_contact.confidence IS
  'Graded, and the grades mean something: 0.93+ is the full name in the address; 0.84-0.92 a name token with initials; 0.60-0.80 a single first name or surname; near 0.50 initials only or a template. Nothing below 0.50 is stored — in particular an address with no name evidence is never kept, however close it sits to the name, because that describes a co-author.';

SELECT count(*) AS rows_before_rerun FROM research_staging.researcher_contact;
