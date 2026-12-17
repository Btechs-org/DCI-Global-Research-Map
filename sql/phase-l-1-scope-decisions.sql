-- Phase L.1 — record the scope decisions, reversibly.
--
-- Three categories are now classified but off the map: permissioned and
-- enterprise blockchain, crypto market econometrics, and DeFi. That is a
-- decision about what the map carries, not a judgement that the research
-- is bad, and it has to be reversible without re-judging 9,000 works.
--
-- The design that makes it reversible: a work's scope_kind never encodes
-- whether it is on the map. It records what the paper is about. Whether a
-- CATEGORY is on the map is one row in scope_kinds.disposition. So
-- reinstating enterprise blockchain is:
--
--   UPDATE research_staging.scope_kinds
--      SET disposition = 'in_scope' WHERE id = 'enterprise_blockchain';
--
-- and 2,683 works become map candidates again, with their original
-- classification, confidence and evidence intact. Nothing is recomputed
-- and nothing was ever thrown away.
--
-- The one place this stops being free is after import: a work that has
-- been copied into public.works is not removed by flipping a disposition.
-- Import therefore has to record which scope_kind each row came from
-- before it runs, and it does not run in this file.

-- ---------------------------------------------------------------------
-- 1. DeFi becomes a named category rather than an abstention
-- ---------------------------------------------------------------------
-- openalex_works.scope_kind has a foreign key to scope_kinds, so this row
-- must exist before the classifier can assign it. Reclassifying first
-- would fail on every DeFi paper.
INSERT INTO research_staging.scope_kinds (id, disposition, label, note, sort_order)
VALUES (
  'defi', 'out_of_scope', 'Decentralized finance',
  'Lending protocols, automated market makers, yield farming, DEX design. Off the map by decision. Tested after the smart-contract rules on purpose, so a DeFi paper about an exploit stays in scope as security research rather than being filed here and dropped.',
  65)
ON CONFLICT (id) DO UPDATE
  SET disposition = EXCLUDED.disposition,
      label       = EXCLUDED.label,
      note        = EXCLUDED.note,
      sort_order  = EXCLUDED.sort_order;

-- ---------------------------------------------------------------------
-- 2. An audit trail for every disposition change
-- ---------------------------------------------------------------------
-- Rollback is only trustworthy if you can see what was changed, when, and
-- why. A trigger records it rather than a convention, because a
-- convention is a thing somebody forgets at 1am.
CREATE TABLE IF NOT EXISTS research_staging.scope_kind_decisions (
  id               bigserial PRIMARY KEY,
  kind_id          text        NOT NULL REFERENCES research_staging.scope_kinds(id),
  from_disposition text,
  to_disposition   text        NOT NULL,
  works_affected   integer,
  decided_by       text        NOT NULL DEFAULT current_user,
  decided_at       timestamptz NOT NULL DEFAULT now(),
  note             text
);

COMMENT ON TABLE research_staging.scope_kind_decisions IS
  'Every change to a category''s disposition. works_affected is the count at the moment of the change, so a later rollback can be checked against what it was meant to restore.';

CREATE OR REPLACE FUNCTION research_staging.log_scope_kind_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'research_staging', 'public'
AS $function$
DECLARE
  n integer;
BEGIN
  IF NEW.disposition IS NOT DISTINCT FROM OLD.disposition THEN
    RETURN NEW;                       -- a label or note edit, not a decision
  END IF;

  SELECT count(*) INTO n
    FROM research_staging.openalex_works
   WHERE scope_kind = NEW.id;

  INSERT INTO research_staging.scope_kind_decisions
    (kind_id, from_disposition, to_disposition, works_affected, note)
  VALUES (NEW.id, OLD.disposition, NEW.disposition, n,
          'disposition changed on ' || NEW.id);

  RETURN NEW;
END; $function$;

DROP TRIGGER IF EXISTS log_disposition_change ON research_staging.scope_kinds;
CREATE TRIGGER log_disposition_change
  AFTER UPDATE ON research_staging.scope_kinds
  FOR EACH ROW EXECUTE FUNCTION research_staging.log_scope_kind_decision();

-- ---------------------------------------------------------------------
-- 3. The decision itself
-- ---------------------------------------------------------------------
-- 'deferred' meant "we have not decided". Leaving it there would have
-- meant better rules just moved papers from one holding pen to another.
UPDATE research_staging.scope_kinds
   SET disposition = 'out_of_scope',
       note = note || ' DECIDED: off the map. Flip disposition back to in_scope to reinstate; works keep their classification.'
 WHERE id IN ('enterprise_blockchain', 'market_econometrics')
   AND disposition <> 'out_of_scope';

-- ---------------------------------------------------------------------
-- 4. What the map would import
-- ---------------------------------------------------------------------
-- One place that answers "what is on the map", derived from disposition
-- rather than from a list of kind names repeated in each script. Flipping
-- a disposition changes this view with no code change anywhere.
CREATE OR REPLACE VIEW research_staging.map_candidates AS
SELECT w.openalex_id, w.title, w.doi, w.publication_year, w.venue,
       w.cited_by_count, w.scope_kind, k.label AS scope_label,
       w.scope_confidence, w.scope_evidence, w.scope_method, w.abstract
  FROM research_staging.openalex_works w
  JOIN research_staging.scope_kinds k ON k.id = w.scope_kind
 WHERE k.disposition = 'in_scope'
   AND COALESCE(w.is_retracted, false) = false
   AND COALESCE(w.is_paratext,  false) = false;

COMMENT ON VIEW research_staging.map_candidates IS
  'Works eligible for import: classified into a category whose disposition is in_scope, and neither retracted nor paratext. Retractions are excluded here rather than during import so that nothing has to remember to exclude them.';
