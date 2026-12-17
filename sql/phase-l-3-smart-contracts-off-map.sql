-- Phase L.3 — smart contracts are only interesting here when they are
-- bitcoin's.
--
-- smart_contract_security was in scope on a documented argument: most
-- stablecoins settle on Ethereum, so Ethereum's security is stablecoin
-- infrastructure. The argument holds, but it is not this map's interest.
-- The 263 works in the category are overwhelmingly Ethereum: Oyente,
-- GASOL, EthIR, SADPonzi, Solidity bytecode analysis, gas optimisation.
-- Good research about a different system.
--
-- Bitcoin's own contracting work is unaffected and stays in scope, because
-- it was never in this category. Script, Tapscript, covenants, discreet
-- log contracts, HTLCs, payment channels and atomic swaps are protocol
-- vocabulary: of the ~180 works in the corpus that use those terms, 137
-- are already classified bitcoin_protocol by PROTOCOL_TERM and
-- PROTOCOL_MECHANISM. Taking this category off the map removes Ethereum
-- application security, not bitcoin contracting.
--
-- One row, and the trigger records it. To reverse:
--   UPDATE research_staging.scope_kinds
--      SET disposition = 'in_scope' WHERE id = 'smart_contract_security';
-- The 263 works keep their classification, confidence and evidence
-- throughout; nothing is recomputed to put them back.

UPDATE research_staging.scope_kinds
   SET disposition = 'out_of_scope',
       note = 'Ethereum and Solidity contract security: vulnerability detection, '
              'formal verification, gas analysis, bytecode tooling. Was in scope on the '
              'argument that stablecoins settle on Ethereum. Taken off the map by '
              'decision: the interest here is smart contracts for bitcoin, which live '
              'in bitcoin_protocol as Script, Tapscript, covenants, DLCs and payment '
              'channels. Flip disposition to in_scope to reinstate.'
 WHERE id = 'smart_contract_security'
   AND disposition <> 'out_of_scope';

-- Reported so the effect is visible in the same output that caused it,
-- rather than needing a separate query to discover what moved.
SELECT k.id, k.disposition, count(w.openalex_id) AS works
  FROM research_staging.scope_kinds k
  LEFT JOIN research_staging.openalex_works w ON w.scope_kind = k.id
 GROUP BY k.id, k.disposition, k.sort_order
 ORDER BY k.disposition, k.sort_order;
