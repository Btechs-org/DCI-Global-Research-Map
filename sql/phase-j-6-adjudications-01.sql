-- Phase J.6 — hand decisions on the five works the rules abstained on,
-- batch 01, after the rules settled at 5 abstentions out of 204.
--
-- Checked in rather than run ad hoc, because a classification nobody can
-- check is a classification nobody should trust, and that applies at least
-- as much to the ones I made myself as to the ones a regex made. Each row
-- below says who decided, on what evidence, and how good the evidence was.
-- scope_method='manual' makes reclassify-works.ts and the fetcher's upsert
-- leave them alone.
--
-- Idempotent: plain UPDATEs keyed on openalex_id.

-- Applied cryptography with no bitcoin, stablecoin or CBDC content.
-- Certificateless PKC key generation with traceable ring signatures is
-- adjacent to Monero's primitives, which is not the same as being about
-- them. Out.
UPDATE research_staging.openalex_works SET
  scope_kind = 'unrelated', scope_confidence = 0.85, scope_method = 'manual',
  scope_evidence = 'manual: certificateless PKC key generation; no bitcoin/stablecoin/CBDC subject matter. Ring signatures are a shared primitive, not shared subject.',
  scope_decided_at = now(), updated_at = now()
WHERE openalex_id = 'https://openalex.org/W7116936369';

-- Payment-channel construction: protocol-layer work. Flagged at lower
-- confidence on purpose — OpenAlex carries no abstract for this record, so
-- this is a judgement from the title and venue (LNCS) alone.
UPDATE research_staging.openalex_works SET
  scope_kind = 'bitcoin_protocol', scope_confidence = 0.7, scope_method = 'manual',
  scope_evidence = 'manual: payment guarantees = payment-channel construction, protocol layer. TITLE-ONLY: no abstract in OpenAlex, so lower confidence than a rule match.',
  scope_decided_at = now(), updated_at = now()
WHERE openalex_id = 'https://openalex.org/W4380634797';

-- Real Ethereum research, but a measurement study of ERC-20 contracts, not
-- security research. Out under the narrow Ethereum definition the project
-- chose: smart-contract SECURITY is in scope, general Ethereum work is not.
-- Recording the reason matters more than the bucket, because if that scope
-- decision is ever revisited this row explains itself.
UPDATE research_staging.openalex_works SET
  scope_kind = 'unrelated', scope_confidence = 0.75, scope_method = 'manual',
  scope_evidence = 'manual: Ethereum token-system measurement, no security angle (no vulnerability/audit/verification/exploit). Out per narrow Ethereum scope = security only.',
  scope_decided_at = now(), updated_at = now()
WHERE openalex_id = 'https://openalex.org/W2902964636';

-- Not papers. LNCS proceedings volumes: an editor list and front matter.
-- The fetcher now skips paratext on the way in, but these two are already
-- staged, and a skip produces no upsert so they would sit at NULL forever.
UPDATE research_staging.openalex_works SET
  scope_kind = 'unrelated', scope_confidence = 0.95, scope_method = 'manual',
  scope_evidence = 'manual: LNCS proceedings volume, not research. Front matter and editor list.',
  scope_decided_at = now(), updated_at = now()
WHERE openalex_id IN ('https://openalex.org/W3113156184',
                      'https://openalex.org/W4237227979');
