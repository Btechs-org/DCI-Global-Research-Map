# Research Relevance Regression — Root-Cause Analysis

**Status:** investigation complete, no remediation applied. Nothing in this
document has been acted on; production records are unchanged.

**Scope of audit:** all 866 publications in `public.works`, of which 842
were imported from `research_staging` in this cycle and 27 predate it.

---

## 1. The regression, measured

Testing every imported publication's title and abstract for any Bitcoin,
stablecoin or CBDC term:

| Measure | Count | Of 842 |
|---|---|---|
| Mentions Bitcoin, Lightning, Taproot, UTXO, CoinJoin, payment channels or HTLCs anywhere | 439 | 52% |
| Names one of those in the **title** | 234 | 28% |
| Mentions stablecoins, Tether, USDT, USDC, depegging or dollarisation anywhere | 49 | 6% |
| **Mentions none of the above, nor CBDC, anywhere in title or abstract** | **333** | **40%** |
| Of those 333, abstract unavailable so absence is unproven | 205 | — |

So roughly 128 publications can be shown from their own text to be
unrelated, and a further 205 cannot be shown either way because no
abstract was retrieved. Under the policy below both outcomes are
disqualifying by default, but they are different findings and are reported
separately: the first is a wrong inclusion, the second is an unverified
one.

Stablecoin coverage is also thin — 49 of 842 — which matters because the
map's stated scope is Bitcoin **and** stablecoins.

## 2. Where eligibility became permissive

`scope_kind = 'bitcoin_protocol'` holds 1,093 staged works. Grouping them
by the evidence string the classifier recorded at the moment of decision:

| Admitting evidence | Works |
|---|---|
| Names Bitcoin or Lightning | 287 |
| Other protocol term (mempool, double-spend, eclipse attack, deanonymisation…) | 253 |
| `blockchain` + a mechanism word | 197 |
| `proof-of-work` | 136 |
| "decentralized / permissionless / public blockchain" + a mechanism word | 101 |
| `proof-of-stake` | 82 |
| Monero, Zcash, Mimblewimble | 37 |

Only 287 of 1,093 were admitted on evidence that names Bitcoin or
Lightning at all. The rest entered a category called `bitcoin_protocol` on
general distributed-systems vocabulary.

Four of those rows are independently indefensible:

- **82 works on proof-of-stake.** Bitcoin uses proof-of-work. A
  proof-of-stake paper is, by definition, not about Bitcoin's consensus.
- **37 works on Monero, Zcash or Mimblewimble.** Different
  cryptocurrencies. `PROTOCOL_TERM` lists them as dispositive evidence of
  Bitcoin protocol research.
- **197 works admitted on `blockchain` + a mechanism word.** Evidence
  strings read literally "blockchain + sharding" (38), "blockchain +
  interoperab" (18), "blockchain + post-quantum" (7), "blockchain +
  cross-chain" (7).
- **101 works admitted on framing language.** `scope-rules.ts` already
  documents that "decentralized blockchain" and "permissionless
  blockchain" are "framing language — the phrase every applied blockchain
  paper uses in its first paragraph — not protocol-layer terms like
  mempool or taproot." They were demoted from dispositive to
  mechanism-gated and were never removed from the Bitcoin category.

## 3. Root causes

### RC-1 — A coarse discovery net was allowed to define inclusion

`script/fetch-openalex-works.ts`:

```
const SEARCH = ["bitcoin", "stablecoin", "cryptocurrency", "cbdc",
                "blockchain", "ethereum"].join(" OR ");
```

This runs against **every publication of every workbook researcher**. Its
own comment states the intent plainly: the filter "casts a deliberately
coarse net for recall" and "precision is scope-rules.ts's job".

The design was sound and the handoff failed. `blockchain` and `ethereum`
were discovery terms, and the classifier that was supposed to be the
precision gate then accepted `blockchain` as sufficient evidence for a
category named after Bitcoin. The discovery query became the inclusion
rule, which is the failure mode the brief names directly.

### RC-2 — Author relevance propagated to publications

Discovery is author-driven: the unit of retrieval is a researcher, and the
corpus is their output. Eligibility is then computed as a **count** of
in-scope works per researcher (`ELIGIBLE_MIN_WORKS = 3`). Nothing in the
pipeline ever asked whether an individual publication deserved inclusion
on its own terms — only whether it matched a rule, and whether its author
matched enough rules.

### RC-3 — One category served two purposes

`bitcoin_protocol` is simultaneously "Bitcoin protocol research" and the
destination for generic consensus, sharding and distributed-systems
security work. Because the bucket is named after Bitcoin, every count,
filter and public statistic reported those 806 non-Bitcoin works as
Bitcoin research. The naming is what made the drift invisible.

### RC-4 — Evidence of relevance was never required or stored

`scope_evidence` records the regex fragment that matched, not a passage, a
reason, or a source. "blockchain + sharding" is a provenance note for a
string comparison; it is not evidence that a paper concerns Bitcoin. There
was no field in which an actual justification could have been written,
so none was.

### RC-5 — A rule was validated against the wrong question

`CHAIN_MECHANISM` (197 works) is mine, added in this cycle. I measured it
and reported ~90% precision on a random sample of 30. That measurement
asked "is this protocol or consensus research?" — and on that question it
was right. It never asked "is this Bitcoin research?", which is the only
question the map's scope cares about. A sample validated against the wrong
predicate is not validation. The same error produced the three wrong
institution merges earlier in this cycle, where a rule was checked against
a table it was about to modify.

## 4. What is not a cause

Stated so the remediation does not chase them:

- `enterprise_blockchain` (3,730), `market_econometrics` (825), `defi` (49)
  and `smart_contract_security` (263) are already classified off-map and
  were never imported. They are not part of this regression.
- No LLM classification is used anywhere in the pipeline. Classification is
  deterministic regex in `script/lib/scope-rules.ts`.
- No semantic or embedding similarity is used for inclusion. The only
  similarity metric in the codebase was trigram matching on institution
  names, which affected affiliations, not publication eligibility, and has
  been replaced with exact matching.
- No citation-expansion ingestion exists. There is no arXiv, IACR, Crossref
  or Semantic Scholar ingestion either; OpenAlex and the Google Scholar
  workbook are the only two sources.

## 5. Proposed policy (not yet implemented)

Replace "matched a rule" with "has evidence", recorded per publication.

| Status | Meaning |
|---|---|
| `verified_bitcoin` | Investigates a Bitcoin-specific component or Bitcoin itself |
| `verified_stablecoin` | Investigates stablecoins or their consequences |
| `qualified_adjacent` | Another network, with a documented Bitcoin or stablecoin connection |
| `needs_review` | Evidence unavailable or ambiguous — the default for uncertainty |
| `out_of_scope` | Fails the criteria, with a recorded reason |
| `duplicate` | Represented by a canonical record |

Two tests decide the first three, and the second is the one that bites:

1. Is a Bitcoin-specific or stablecoin-specific subject actually studied?
2. Would the paper be fundamentally the same work with Bitcoin and
   stablecoins removed? If yes, it is too general.

Test 2 disqualifies every proof-of-stake paper, every Monero or Zcash
paper, and the "blockchain + sharding" class, without needing a keyword
argument about any of them.

Terms that are Bitcoin-specific and therefore sufficient on their own:
Taproot, Tapscript, Bitcoin Script, UTXO, CoinJoin, SegWit, Lightning
Network, HTLC, discreet log contract, Nakamoto consensus, mempool,
`OP_RETURN`, satoshi, BIP-numbered proposals.

Terms that are **not** sufficient on their own, each currently treated as
if it were: blockchain, distributed ledger, proof-of-work, proof-of-stake,
consensus, sharding, zero-knowledge, post-quantum, smart contract,
Ethereum, DeFi, NFT.

## 6. Proposed schema (additive, reversible)

- `research_staging.relevance_audit` — one row per publication: proposed
  status, category, qualifying topic, evidence source (title / abstract /
  full text), the supporting passage, reason, confidence, policy version,
  decided_at, decided_by. Written by the audit; nothing in `public` reads
  it until a change is approved.
- `public.works.visibility` — `'public'` or `'quarantined'`, defaulting to
  `'public'`. Quarantine hides a work from listings and counts without
  deleting it, its authorship links, or its provenance.
- `policy_version` on the audit row, so a re-audit under revised criteria
  is comparable rather than destructive.

No table is dropped. No publication, researcher, institution or authorship
link is deleted. `imported_works` and `imported_researchers` already
preserve the full path back to source.

## 7. Approval required before anything changes

1. Confirm the policy in section 5, in particular that proof-of-stake,
   Monero, Zcash and "blockchain + mechanism" are out of scope.
2. Confirm quarantine-by-visibility rather than deletion.
3. Decide the default for the 205 publications with no retrievable
   abstract: `needs_review` (recommended, and they stay public meanwhile)
   or quarantined until evidence is found.
4. Then: the record-level report for every one of the 866, and only after
   that, the migration.

Researcher and institution relationships are out of scope for the first
pass. A researcher is re-assessed only after the publication audit, and
only on whether any qualifying work remains.
