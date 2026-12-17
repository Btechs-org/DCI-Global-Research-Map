# Research Relevance Audit — Record-Level Report

**Policy:** `v1` (`script/lib/relevance-policy.ts`)
**Status:** applied. 434 publications quarantined, 432 public.
**Reversal:** two UPDATE statements, at the top of `sql/phase-m-4-apply-quarantine.sql`.

The queryable record is `research_staging.relevance_audit_report` — one row
per publication with its title, DOI, prior classification, the evidence
string the old classifier recorded, the new verdict, the sentence that
verdict rests on, and the reason. This document is the summary; that view
is the report.

---

## 1. Outcome

| | Before | After |
|---|---|---|
| Publications on the public map | 866 | **432** |
| Quarantined | 0 | **434** |
| Authorship links | 990 | **990** — nothing deleted |
| Researchers | 134 | 134, of which **104** have a public publication |
| Institutions | 115 | 115, of which **82** have a public publication |

842 publications were audited. The remaining 25 predate the staging
pipeline, have no OpenAlex record to key on, and were curated by hand;
by decision they stay public and unaudited.

## 2. Verdicts

| Status | Count | Share |
|---|---|---|
| `verified_bitcoin` | 366 | 43.5% |
| `out_of_scope` | 287 | 34.1% |
| `needs_review` | 147 | 17.5% |
| `verified_stablecoin` | 42 | 5.0% |
| `qualified_adjacent` | 0 | — |

By category: **A** (Bitcoin) 351, **B** (stablecoins) 42, **D**
(government and community) 15, **C** (adjacent networks) 0.

Category C is zero by construction, not by absence. A paper about USDT on
TRON contains a stablecoin term, so it qualifies as Category B directly;
the adjacent-network branch only fires where a chain is studied alongside
digital dollarisation with no stablecoin named. If that is not the
intended reading of Category C, the policy needs changing rather than the
data.

Evidence the verdicts rest on: **title** 412, **abstract** 363, **none**
67. `evidence_overclaimed` is **0** — no verdict cites a source stronger
than the evidence that exists for that publication.

## 3. Why publications were rejected

**Out of scope — 287**

| Reason | Count |
|---|---|
| No Bitcoin, stablecoin or qualifying subject anywhere in title or abstract | 123 |
| Studies a consensus mechanism Bitcoin does not use | 73 |
| Concerns another cryptocurrency (Monero, Zcash, Litecoin, NFTs) | 31 |
| CBDC with no comparison to Bitcoin or stablecoins | 27 |
| DeFi with no stablecoin connection | 13 |
| An applied domain study with no Bitcoin or stablecoin connection | 4 |
| Fails the removal test — unchanged with any other asset in its place | 2 |
| Other | 14 |

**Needs review — 147**

| Reason | Count |
|---|---|
| No abstract exists in OpenAlex and no open copy has been read | 67 |
| Studies a Bitcoin-originated technique with no system named | 44 |
| Named once, in a sentence introducing prior literature | 23 |
| Names Bitcoin but the subject could not be identified | 12 |
| Price research where Bitcoin may or may not be substantive | 1 |

The 44 Bitcoin-originated cases are the most likely to be wrongly held:
selfish mining, payment channels, atomic swaps and scriptless scripts are
Bitcoin techniques that other systems also implement. They are in review
rather than rejected precisely because a keyword cannot settle them.

## 4. Where the drift came from

| Prior classification | Audited | Out of scope | Needs review | Verified |
|---|---|---|---|---|
| `bitcoin_protocol` | 744 | 253 | 136 | 355 |
| `cbdc` | 32 | 29 | 2 | 1 |
| `bitcoin_adoption` | 28 | 4 | 9 | 15 |
| `stablecoin` | 38 | 1 | 0 | 37 |

**257 publications previously classified as Bitcoin research are out of
scope**, 34% of that category. The stablecoin category, by contrast, was
almost entirely correct: 37 of 38 survived. The regression was specific to
`bitcoin_protocol`, which is the category that had been accepting generic
distributed-systems vocabulary.

### False positives, with the evidence the old classifier recorded

| Publication | Admitted on |
|---|---|
| Securify: Practical Security Analysis of Smart Contracts | "permissionless blockchain + security" |
| A Survey on Blockchain Interoperability | "blockchain + interoperab" |
| Survey: Sharding in Blockchains | "blockchain + sharding" |
| RingCT 2.0 … for Blockchain Cryptocurrency Monero | "monero" |
| A Survey on Long-Range Attacks for Proof of Stake Protocols | "proof of stake" |
| A First Look at Browser-Based Cryptojacking | "monero" |
| Equihash: Asymmetric Proof-of-Work … | "proof-of-work" |
| Hermes: Fault-tolerant middleware for blockchain interoperability | "blockchain + interoperab" |
| A Secure Cryptocurrency Scheme Based on Post-Quantum Blockchain | "blockchain + post-quantum" |
| On the Just-In-Time Discovery of Profit-Generating Transactions in DeFi | "double-spend" |

Each of those evidence strings is a regex fragment. None is a reason to
believe the paper concerns Bitcoin, and that is the root cause in one
column.

## 5. Relationships, which were not touched

No researcher, institution, affiliation or authorship link was removed.
All 990 authorship links survive, pointing at quarantined works as well as
public ones, so restoring a publication restores its credits with it.

- **30 researchers have no public publication** (104 of 134 do). A further
  9 appear in `researcher_relevance_impact` as having no *verified* work
  once review-queue papers are counted as unresolved, giving 39 to look at.
- **33 institutions have no public publication** (82 of 115 do).

Per the brief these are questions, not consequences. A researcher is not
removed because their work was reclassified, and many of the 30 are
waiting on review-queue papers rather than on rejections.
`research_staging.researcher_relevance_impact` lists them with counts.

## 6. What is not done

1. **The ingestion gate.** The pipeline can still import a publication
   without a relevance verdict. Until `assess()` runs at ingestion and
   blocks on anything that is not verified, this audit is a one-off
   cleanup rather than a safeguard — step 6 of the brief and the only part
   that prevents recurrence.
2. **The staged corpus.** 8,105 publications were never imported and have
   not been audited. The policy may find genuinely relevant research among
   them; this pass only removed wrong inclusions, it did not look for
   wrong exclusions.
3. **Full text.** 176 verdicts would benefit from it, and 24 of the 67
   no-abstract publications have a reachable PDF. None has been read.
4. **The 25 curated originals**, by decision.
5. **Public counters and activity feeds** beyond the three publication
   functions. `researcher_works`, `entity_works` and `search_works` now
   filter on visibility; anything that counts works elsewhere has not been
   re-checked.

## 7. Known weaknesses in policy v1

Stated because a classifier's failure modes should be documented by whoever
wrote it, not discovered later.

- **Title-weighted.** 412 of 842 verdicts rest on a title. Titles are
  accurate about subject but terse, and 67 publications have nothing else.
- **No full-text reading**, so "would this be the same paper without
  Bitcoin" is answered from an abstract, where the answer is sometimes
  genuinely unavailable.
- **`secur(?:e|ity|ing)` matches "securities"**, a finance word. Tolerated
  because the rule also requires a Bitcoin term in the same text, but it is
  a known imprecision.
- **Prefix terms were broken in the first run.** The topic list had a
  trailing word boundary on the whole group, so "anonym" never matched
  "anonymity" and "An Analysis of Anonymity in the Bitcoin System" (783
  citations) was reported as having no qualifying subject. Fixed, and the
  nine specimens are now regression tests — but it ran against all 842
  once, and any conclusion drawn from that first run is void.
