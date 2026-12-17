/**
 * Relevance regression suite. Each case is an example from the remediation
 * brief or a real specimen from the audit. `expect` accepts several statuses
 * where the brief treats a case as borderline.
 */
import { assess, type RelevanceStatus } from "./relevance-policy";

type Case = {
  title: string;
  abstract?: string | null;
  expect: RelevanceStatus | RelevanceStatus[];
  note?: string;
};

const cases: Case[] = [
  // positive, from the brief
  { title: "Deanonymisation of Bitcoin transactions through address clustering",
    abstract: "We analyse the Bitcoin transaction graph and cluster addresses to measure privacy loss.",
    expect: "verified_bitcoin" },
  { title: "Routing security in the Lightning Network",
    abstract: "We examine channel jamming and probing attacks against payment routing.",
    expect: "verified_bitcoin", note: "qualifies without the word Bitcoin" },
  { title: "Measuring mining decentralisation in Bitcoin",
    abstract: "Hashrate concentration across pools is estimated from block attribution.",
    expect: "verified_bitcoin" },
  { title: "Taproot and Schnorr signature security for Bitcoin",
    abstract: "We assess the security of the Schnorr signature scheme as deployed in Taproot.",
    expect: "verified_bitcoin" },
  { title: "USDT use for cross-border remittances in Southeast Asia",
    abstract: "Survey evidence on Tether use by migrant workers sending money home.",
    expect: "verified_stablecoin" },
  { title: "USDC settlement infrastructure and payment finality",
    abstract: "We measure settlement latency and finality for USD Coin payments.",
    expect: "verified_stablecoin" },
  { title: "Reserve composition and run risk in stablecoins",
    abstract: "We model redemption pressure against disclosed reserve attestations.",
    expect: "verified_stablecoin" },
  { title: "Stablecoins and the transmission of monetary policy",
    abstract: "We study how stablecoin issuance affects central bank policy transmission.",
    expect: "verified_stablecoin" },
  { title: "Adoption of TRON-based USDT payments among merchants",
    abstract: "We analyse TRC-20 Tether transfers and merchant acceptance.",
    expect: ["verified_stablecoin", "qualified_adjacent"] },
  { title: "Transaction censorship and address freezing in stablecoins",
    abstract: "Issuer blacklisting of USDC and USDT addresses is measured on chain.",
    expect: "verified_stablecoin" },

  // negative, from the brief
  { title: "A Blockchain Consensus Protocol With Horizontal Scalability",
    abstract: "We propose a sharded consensus protocol improving throughput in permissioned ledgers.",
    expect: "out_of_scope", note: "real specimen: previously classified bitcoin_protocol" },
  { title: "GASOL: Gas Analysis and Optimization for Ethereum Smart Contracts",
    abstract: "A static analyser that reduces gas consumption of Solidity contracts.",
    expect: "out_of_scope" },
  { title: "A Deep Dive into NFT Whales: A Longitudinal Study of the NFT Trading Ecosystem",
    abstract: "We characterise trading behaviour of large non-fungible token holders.",
    expect: "out_of_scope" },
  { title: "Efficient zero-knowledge arguments for arithmetic circuits",
    abstract: "We construct a succinct argument system with improved prover time.",
    expect: "out_of_scope", note: "a primitive Bitcoin could theoretically use is not eligible" },
  { title: "Detecting reentrancy vulnerabilities in smart contracts via symbolic execution",
    abstract: "We find reentrancy bugs in deployed contracts using symbolic execution.",
    expect: "out_of_scope" },
  { title: "Forecasting meme coin returns with social media sentiment",
    abstract: "We predict dogecoin and shiba inu returns from Twitter sentiment.",
    expect: "out_of_scope" },
  { title: "Financial inclusion and mobile money in Kenya",
    abstract: "We assess the effect of mobile money agents on household savings.",
    expect: "out_of_scope" },
  { title: "Liquidity provision in automated market makers for governance tokens",
    abstract: "We model impermanent loss for token pairs on a decentralised exchange.",
    expect: "out_of_scope" },
  { title: "Byzantine fault tolerant replication for wide-area storage",
    abstract: "A BFT replication protocol tolerating f faults with reduced message complexity.",
    expect: "out_of_scope" },

  // the four indefensible classes found in the audit
  { title: "A Secure and Efficient Blockchain Sharding Scheme via Hybrid Consensus",
    abstract: "Sharding with a hybrid consensus mechanism improves blockchain throughput.",
    expect: "out_of_scope", note: "the 'blockchain + sharding' class, 197 works" },
  { title: "Analysis of long-range attacks in proof-of-stake protocols",
    abstract: "We study costless simulation and long-range attacks under proof of stake.",
    expect: "out_of_scope", note: "Bitcoin is proof-of-work; 82 works" },
  { title: "Traceability analysis of Monero ring signatures",
    abstract: "We evaluate traceability of Monero transactions using ring signature analysis.",
    expect: "out_of_scope", note: "a different cryptocurrency; 37 works" },
  { title: "Security and privacy in public blockchains: a survey",
    abstract: "We survey security and privacy mechanisms across public blockchain systems.",
    expect: "out_of_scope", note: "PROTOCOL_FRAMING class, 101 works" },

  // borderline, from the brief
  { title: "A survey of distributed ledger architectures for enterprise deployment",
    abstract: "Bitcoin is one early example. We then compare permissioned architectures for supply chain use.",
    expect: ["out_of_scope", "needs_review"], note: "Bitcoin as background only" },
  { title: "Tokenised deposits and the future of commercial bank money",
    abstract: "Related work includes stablecoins. Our model concerns tokenised deposit liabilities and bank balance sheets.",
    expect: "needs_review", note: "stablecoins once in a literature review" },
  { title: "Threshold signatures from class groups",
    abstract: "Our scheme could be applied to cryptocurrency custody.",
    expect: ["out_of_scope", "needs_review"], note: "primitive usable by Bitcoin" },
  { title: "Measuring transaction fee dynamics on Ethereum",
    abstract: "We characterise gas price dynamics in the Ethereum fee market.",
    expect: "out_of_scope", note: "a chain stablecoins use, without studying stablecoin activity" },
  { title: "Comparative volatility of Bitcoin, gold and equities",
    abstract: "We estimate GARCH models for Bitcoin, gold and the S&P 500.",
    expect: ["needs_review", "out_of_scope"], note: "Bitcoin substantive but price-only" },

  // real specimens recovered by precise vocabulary
  { title: "QUIC Bitcoin: Fast and Secure Peer-to-Peer Payments and Payment Channels",
    expect: "verified_bitcoin", note: "title only, no abstract available" },
  { title: "The Bitcoin P2P Network", expect: "verified_bitcoin", note: "title only" },
  { title: "Bitcoin over Tor isn't a Good Idea", expect: "verified_bitcoin", note: "title only" },
  { title: "CoinShuffle: Practical Decentralized Coin Mixing for Bitcoin",
    expect: "verified_bitcoin" },

  // CBDC: in scope only where compared to Bitcoin or stablecoins
  { title: "Design choices for central bank digital currency: policy and technical considerations",
    abstract: "We set out architecture and policy choices facing a central bank issuing a retail digital currency.",
    expect: "out_of_scope", note: "real specimen; pure domestic CBDC design" },
  { title: "A survey of research on retail central bank digital currency",
    abstract: "We survey the literature on retail CBDC design, adoption and remuneration.",
    expect: "out_of_scope", note: "real specimen" },
  { title: "Stablecoins and central bank digital currency: competition for the digital dollar",
    abstract: "We compare privately issued stablecoins with a prospective CBDC as settlement assets.",
    expect: "verified_stablecoin", note: "the comparison is the subject" },
  { title: "Would a central bank digital currency displace Bitcoin as a payment rail?",
    abstract: "We model substitution between a retail CBDC and Bitcoin payments for remittances.",
    expect: "verified_bitcoin", note: "Bitcoin is a substantive term of the comparison" },

  // Prefix terms must match inflected words. Real specimens the first audit run
  // reported as having no qualifying subject.
  { title: "An Analysis of Anonymity in the Bitcoin System",
    expect: "verified_bitcoin", note: "783 cites; anonym must match anonymity" },
  { title: "An inquiry into money laundering tools in the Bitcoin ecosystem",
    expect: "verified_bitcoin", note: "394 cites; launder must match laundering" },
  { title: "Secure Multiparty Computations on Bitcoin",
    expect: "verified_bitcoin", note: "348 cites; secur must match Secure" },
  { title: "Mixcoin: Anonymity for Bitcoin with Accountable Mixes",
    expect: "verified_bitcoin", note: "439 cites" },
  { title: "Sex, Drugs, and Bitcoin: How Much Illegal Activity Is Financed through Cryptocurrencies?",
    expect: "verified_bitcoin", note: "1,082 cites; illegal activit" },
  { title: "Bitcoin Transaction Malleability and MtGox",
    expect: "verified_bitcoin", note: "234 cites; malleab must match Malleability" },
  { title: "Secure High-Rate Transaction Processing in Bitcoin",
    expect: "verified_bitcoin", note: "713 cites" },
  { title: "Regulation of Bitcoin exchanges in the European Union",
    expect: "verified_bitcoin", note: "regulat must match Regulation" },
  /* And the guard against over-matching the other way: a bare "fee" in the
     list would match "feedback", so it is written "fees?\\b". */
  { title: "Bitcoin user feedback and interface preferences",
    expect: "needs_review", note: "fee must NOT match feedback" },

  // Bitcoin-originated techniques with no system named: review, neither
  // rejection nor acceptance.
  { title: "Semi-selfish mining based on hidden Markov decision process",
    abstract: "We model a semi-selfish mining strategy and its revenue under a hidden Markov decision process.",
    expect: "needs_review", note: "102 cites; was discarded" },
  { title: "Towards Secure and Efficient Payment Channels",
    abstract: "We present a payment channel construction with reduced on-chain footprint.",
    expect: "needs_review" },
  { title: "Universal Atomic Swaps: Secure Exchange of Coins Across All Blockchains",
    abstract: "We build atomic swaps that work across heterogeneous chains.",
    expect: "needs_review", note: "137 cites; was discarded" },
  /* But a paper that names its system has told us what it is about. */
  { title: "Ethereum Eclipse Attacks",
    abstract: "We demonstrate eclipse attacks against the Ethereum peer-to-peer network.",
    expect: "out_of_scope", note: "names Ethereum" },
  { title: "DLSAG: Non-interactive Refund Transactions for Interoperable Payment Channels in Monero",
    abstract: "We construct refundable payment channels for Monero.",
    expect: "out_of_scope", note: "names Monero" },

  // DeFi, which had no rule at all
  { title: "On the Just-In-Time Discovery of Profit-Generating Transactions in DeFi Protocols",
    abstract: "We find profitable arbitrage transactions across decentralised finance protocols.",
    expect: "out_of_scope", note: "116 cites" },
  { title: "TWAP Oracle Attacks: Easier Done than Said?",
    abstract: "We study oracle manipulation against time-weighted average price oracles in DeFi.",
    expect: "out_of_scope" },
  /* DeFi that is genuinely about stablecoins still qualifies, because the
     stablecoin branch runs first. */
  { title: "Does DeFi remove the need for trust? Evidence from stablecoin lending",
    abstract: "We study collateralised lending of USDC and DAI on decentralised protocols.",
    expect: "verified_stablecoin", note: "real title from the corpus" },

  // unverifiable must never be admitted
  { title: "Blockchain Interoperability", expect: "needs_review",
    note: "title only, no abstract: unknown, not out of scope" },
  { title: "A Comprehensive Review of Quantum-Resistant Architectures for Blockchain Security",
    expect: "needs_review", note: "title only; absence of evidence is not evidence" },
];

let pass = 0; const failures: string[] = [];
for (const c of cases) {
  const got = assess({ title: c.title, abstract: c.abstract ?? null });
  const want = Array.isArray(c.expect) ? c.expect : [c.expect];
  if (want.includes(got.status)) pass++;
  else failures.push(
    `want ${want.join(" or ")}  got ${got.status}\n      ${c.title}\n      reason: ${got.reason}`);
}
console.log(`\n${pass} passed, ${failures.length} failed`);
for (const f of failures) console.log(`\nFAIL  ${f}`);
if (failures.length) process.exit(1);
