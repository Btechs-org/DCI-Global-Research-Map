/**
 * DCI research inclusion policy, version 1. Every assessment carries the
 * sentence it relied on and names its source.
 *
 * The test: would the paper still be about the same subject if Bitcoin and
 * stablecoins were removed? If yes, it is too general. Vocabulary alone is
 * sufficient only where it is Bitcoin-exclusive ("Taproot").
 *
 * The list is exclusive by intent, so uncertainty resolves to needs_review,
 * never to inclusion.
 */

export const POLICY_VERSION = "v1";

export type RelevanceStatus =
  | "verified_bitcoin"
  | "verified_stablecoin"
  | "qualified_adjacent"
  | "needs_review"
  | "out_of_scope";

export type EvidenceSource = "title" | "abstract" | "full_text" | "none";

export interface Assessment {
  status: RelevanceStatus;
  /** A, B, C or D from the brief. Null when not included. */
  category: "A" | "B" | "C" | "D" | null;
  topic: string | null;
  evidenceSource: EvidenceSource;
  /** The sentence the decision rests on, quoted. Never a regex fragment. */
  passage: string | null;
  reason: string;
  confidence: number;
  /** True when a fuller source would plausibly change the answer. */
  wantsFullText: boolean;
}

export interface WorkText {
  title: string;
  abstract?: string | null;
  fullText?: string | null;
}

// Vocabulary

// Bitcoin-exclusive: these cannot appear in a paper about another system, so
// one is sufficient. A Lightning routing paper need never write "Bitcoin".
const BITCOIN_EXCLUSIVE =
  /\b(taproot|tapscript|bitcoin script|op_return|\butxo\b|coinjoin|payjoin|segwit|segregated witness|lightning network|hashed timelock|\bhtlc\b|discreet log contract|nakamoto consensus|mempool|bitcoin core|\bbip[- ]?\d+|miniscript|bitvm|satoshi nakamoto|\bsatoshis?\b|silent payments|stratum v2|erlay|compact blocks?|payment channel network)\b/i;

/* Needs "bitcoin" alongside it. Each describes a subject the brief lists
   under Category A, so bitcoin plus one of these is Bitcoin research. */
const BITCOIN_TOPIC = new RegExp(
  // Each term carries its own ending: \b where it must be a whole word, nothing
  // where it is a prefix. A trailing \b on the whole group would stop "anonym"
  // matching "anonymity".
  "\\b(?:" + [
    // consensus and mining
    "mining", "miner", "hash ?rate", "proof[- ]of[- ]work", "difficulty",
    "consensus", "fork", "orphan block", "selfish min", "51%",
    "double[- ]spend", "eclipse attack", "sybil", "propagat",
    // privacy and forensics
    "privacy", "anonym", "deanonymi", "mixing", "mixer", "tumbl",
    "trac(?:e|es|ed|ing|k|king)", "forensic", "illicit", "illegal activit",
    "launder", "ransomware", "dark ?(?:net|market)",
    // keys, wallets, custody
    "wallet", "custod", "key management", "multisig", "threshold signature",
    "schnorr", "script",
    // scaling and fees
    "scalab", "scaling", "throughput", "malleab", "fees?\\b", "payment",
    "confirmation time", "block (?:size|reward|interval)",
    // money, adoption, policy
    "remittance", "adopt", "financial inclusion", "unbanked", "sovereign",
    "monetary", "inflation", "legal tender", "regulat", "polic(?:y|ies)",
    "tax(?:ation|es)?\\b",
    // infrastructure and resilience
    "energy", "electricity", "carbon", "censor", "resilien",
    "secur(?:e|ity|ing)", "attack", "vulnerab", "exploit",
    // network
    "node", "peer[- ]to[- ]peer", "p2p\\b", "tor\\b", "network topology",
  ].join("|") + ")", "i");

// Stablecoins, by named system and as a category. "dai" needs a boundary and a
// companion term: it is also a common word and a surname.
const STABLECOIN_SPECIFIC =
  /\b(stablecoins?|stable[- ]coins?|tether|\busdt\b|\busdc\b|usd coin|\bbusd\b|\btusd\b|\bpyusd\b|\bfrax\b|\bgusd\b|depeg\w*|de[- ]peg\w*|reserve attestation|algorithmic stablecoin|fiat[- ]backed|fiat[- ]collateral|terrausd|\bustc?\b.{0,20}collapse|\blibra\b|\bdiem\b)\b/i;

/* Dollarisation only counts when it is about a digital dollar instrument,
   not about 1990s Ecuador. */
const DOLLARISATION =
  /\b(digital dollari[sz]ation|crypto[- ]dollari[sz]ation|dollari[sz]ation)\b/i;

// Category C. These establish nothing alone, so they are only read alongside a
// Bitcoin or stablecoin term.
const ADJACENT_CHAIN =
  /\b(ethereum|\btron\b|\btrc[- ]?20\b|\berc[- ]?20\b|solana|binance smart chain|\bbsc\b|polygon|avalanche|arbitrum|optimism|layer[- ]?2)\b/i;

/* Category D. Government, community and inclusion work, which qualifies
   only with a Bitcoin or stablecoin term present. */
const GOVERNMENT_COMMUNITY =
  /\b(regulat\w*|legislat\w*|central bank|government|policy|sanction\w*|\baml\b|\bkyc\b|consumer protection|financial stability|financial inclusion|unbanked|remittance|cross[- ]border payment|monetary sovereignty|capital control|tax\w*|illicit finance|local communit\w*|informal econom\w*)\b/i;

// Concepts invented for Bitcoin that later spread (selfish mining, payment
// channels, atomic swaps). Not Bitcoin-exclusive, so they route to review,
// unless the paper names another system, which puts it out.
const BITCOIN_ORIGINATED =
  /\b(selfish min|block withhold|atomic swap|payment channel|off[- ]chain payment|scriptless script|eclipse attack|double[- ]spend|51%|longest chain|chain reorg|mining pool|hash ?rate|stratum|fee sniping|time[- ]bandit)/i;

// DeFi is ineligible. Placed after the stablecoin branch, so DeFi work about
// stablecoin lending or a stablecoin exploit still qualifies.
const DEFI_TERM =
  /\b(defi\b|decentrali[sz]ed finance|automated market maker|\bamm\b|yield farming|liquidity (?:pool|mining)|flash loan|\bdex\b|impermanent loss|oracle manipulation|\bmev\b|maximal extractable|just[- ]in[- ]time liquidity)/i;

// State digital currency is in scope only when compared with Bitcoin or
// stablecoins, and those cases already qualify elsewhere. This exists so pure
// CBDC design work is rejected with its own reason.
const CBDC_TERM =
  /\b(cbdc|central bank digital currenc\w*|retail digital currenc\w*|wholesale digital currenc\w*|digital euro|digital yuan|e[- ]cny|digital rupee|digital pound|sand dollar|\bdrex\b)\b/i;

/* Other cryptocurrencies. A paper about these is a paper about them. */
const OTHER_COIN =
  /\b(monero|zcash|zerocash|mimblewimble|grin|beam|dash\b|litecoin|dogecoin|shiba|meme ?coins?|cardano|polkadot|ripple|\bxrp\b|\bnft\b|non[- ]fungible)\b/i;

// Consensus mechanisms Bitcoin does not use. A proof-of-stake paper is not
// about Bitcoin's consensus.
const NOT_BITCOIN_CONSENSUS =
  /\b(proof[- ]of[- ](stake|authority|space|elapsed time|burn)|delegated proof|\bbft\b|byzantine fault toleran\w*|tendermint|raft consensus)\b/i;

/* Price research that would be the same paper about any asset. The removal
   test, as vocabulary. */
const GENERIC_PRICE =
  /\b(garch|volatility (spillover|clustering|forecast\w*)|safe[- ]haven|portfolio diversif\w*|asset pricing|herding|multifractal|price prediction|price forecast\w*|\barima\b|\blstm\b|sentiment analysis|technical trading|market efficien\w*|hedg\w*)\b/i;

/* Applied-domain words. A blockchain paper about supply chains is a supply
   chain paper. */
const APPLIED_DOMAIN =
  /\b(supply chain|internet of things|\biot\b|healthcare|health record|e[- ]?health|medical|patient|smart (grid|city|home|farming|manufactur\w*)|vehicular|internet of vehicles|\buav\b|drone|agricultur\w*|e[- ]?voting|land registr|digital twin|edge computing|cloud (computing|storage)|federated learning|wireless sensor|\b[56]g\b|higher education|e[- ]?learning|student record|counterfeit|food safety|energy trading|identity management|access control|digital rights)\b/i;

// Evidence location

interface Hit { source: EvidenceSource; passage: string; matched: string }

/** Sentence containing the first match, trimmed to something quotable. */
function sentenceAround(text: string, index: number, matched: string): string {
  const start = Math.max(0, text.lastIndexOf(".", index) + 1);
  let end = text.indexOf(".", index + matched.length);
  if (end === -1) end = text.length;
  const s = text.slice(start, Math.min(end + 1, start + 400)).trim();
  return s.length > 12 ? s : text.slice(Math.max(0, index - 80), index + 160).trim();
}

/**
 * First match, searching title, then abstract, then full text: a term in the
 * title is a claim about the paper, the same term in a full text may be one
 * sentence of related work.
 */
function find(w: WorkText, re: RegExp): Hit | null {
  const sources: [EvidenceSource, string | null | undefined][] = [
    ["title", w.title],
    ["abstract", w.abstract],
    ["full_text", w.fullText],
  ];
  for (const [source, text] of sources) {
    if (!text) continue;
    const m = re.exec(text);
    if (!m) continue;
    return { source, passage: sentenceAround(text, m.index, m[0]), matched: m[0].toLowerCase() };
  }
  return null;
}

/** How many times a term occurs across everything available. */
function occurrences(w: WorkText, re: RegExp): number {
  const all = [w.title, w.abstract, w.fullText].filter(Boolean).join(" ");
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  return (all.match(g) ?? []).length;
}

const BITCOIN_WORD = /\bbitcoins?\b|\bbtc\b/i;

// Framing that marks a mention as a citation, not a subject. Tested against the
// sentence the term was found in. "including" is absent: it appears in
// substantive sentences as often.
const PASSING_MENTION =
  /\b(related work|prior work|previous work|existing work|the literature|literature review|such as|for example|for instance|e\.g\.|among others|inter alia|as well as other)\b/i;

const looksLikeCitation = (passage: string | null) =>
  Boolean(passage) && PASSING_MENTION.test(passage!);

// The assessment

export function assess(w: WorkText): Assessment {
  const has = (re: RegExp) => find(w, re);
  const hasAnyText = Boolean(w.abstract || w.fullText);

  const btcExclusive = has(BITCOIN_EXCLUSIVE);
  const btcWord      = has(BITCOIN_WORD);
  const stable       = has(STABLECOIN_SPECIFIC);
  const dollar       = has(DOLLARISATION);

  // Category B first: stablecoin work is the thinnest part of the corpus and
  // the most likely to be mislabelled by a rule written for Bitcoin.
  if (stable) {
    // The same removal test as Category A: a paper that names a stablecoin once
    // while being about something else is not stablecoin research. No later
    // rule can catch a gap here.
    const stableMentions = occurrences(w, STABLECOIN_SPECIFIC);
    const stableInTitle  = STABLECOIN_SPECIFIC.test(w.title);
    if (!stableInTitle && stableMentions <= 1) {
      const generic  = has(GENERIC_PRICE);
      const applied  = has(APPLIED_DOMAIN);
      const citation = looksLikeCitation(stable.passage);
      if (generic || applied || citation) {
        const why = citation ? "in a sentence that introduces prior literature"
                  : generic  ? "alongside general price research"
                  : "alongside an applied-domain subject";
        return {
          status: "needs_review", category: null, topic: null,
          evidenceSource: stable.source, passage: stable.passage,
          reason: `Stablecoins are named once, not in the title, ${why}; a human must decide whether this is stablecoin research or a passing citation.`,
          confidence: 0.35, wantsFullText: !w.fullText,
        };
      }
    }
    return {
      status: "verified_stablecoin", category: "B",
      topic: stableTopic(w, stable.matched),
      evidenceSource: stable.source, passage: stable.passage,
      reason: `Investigates stablecoins; evidence term "${stable.matched}" in the ${label(stable.source)}.`,
      confidence: stable.source === "title" ? 0.95 : 0.85,
      wantsFullText: false,
    };
  }

  // Category A: Bitcoin-exclusive vocabulary needs no corroboration.
  if (btcExclusive) {
    return {
      status: "verified_bitcoin", category: "A",
      topic: bitcoinTopic(w, btcExclusive.matched),
      evidenceSource: btcExclusive.source, passage: btcExclusive.passage,
      reason: `Studies a Bitcoin-specific component; "${btcExclusive.matched}" is Bitcoin-exclusive vocabulary, found in the ${label(btcExclusive.source)}.`,
      confidence: btcExclusive.source === "title" ? 0.95 : 0.85,
      wantsFullText: false,
    };
  }

  // Category A: the word plus a subject.
  if (btcWord) {
    const topic = has(BITCOIN_TOPIC);
    const mentions = occurrences(w, BITCOIN_WORD);
    const inTitle = BITCOIN_WORD.test(w.title);

    // The removal test: one mention, not in the title, and a generic price or
    // applied subject. The paper would be the same with any asset in place of
    // Bitcoin.
    const generic = has(GENERIC_PRICE);
    const applied = has(APPLIED_DOMAIN);

    const citation = looksLikeCitation(btcWord.passage);

    if (!inTitle && mentions <= 1 && (generic || applied)) {
      const why = generic ? "a price or market-econometrics study" : "an applied-domain study";
      return {
        status: "out_of_scope", category: null, topic: null,
        evidenceSource: (generic ?? applied)!.source,
        passage: (generic ?? applied)!.passage,
        reason: `Bitcoin is mentioned once and not in the title; the paper is ${why} that would be unchanged with any other asset or ledger in its place.`,
        confidence: 0.75, wantsFullText: !w.fullText,
      };
    }

    // Named once, in a sentence citing literature. Review, not reject: the
    // subject may still be Bitcoin.
    if (!inTitle && mentions <= 1 && citation) {
      return {
        status: "needs_review", category: null, topic: null,
        evidenceSource: btcWord.source, passage: btcWord.passage,
        reason: "Bitcoin is named once, not in the title, in a sentence introducing prior literature; a human must decide whether it is the subject or a citation.",
        confidence: 0.35, wantsFullText: !w.fullText,
      };
    }

    if (generic && !inTitle) {
      return {
        status: "needs_review", category: null, topic: null,
        evidenceSource: generic.source, passage: generic.passage,
        reason: "Mentions Bitcoin but reads as general price or market research; needs a human to decide whether Bitcoin is a substantive focus or one asset among several.",
        confidence: 0.4, wantsFullText: !w.fullText,
      };
    }

    if (topic) {
      const gov = has(GOVERNMENT_COMMUNITY);
      const isD = Boolean(gov) && !/\b(mining|consensus|protocol|privacy|wallet|script)\b/i.test(w.title);
      return {
        status: "verified_bitcoin", category: isD ? "D" : "A",
        topic: isD ? govTopic(gov!.matched) : bitcoinTopic(w, topic.matched),
        evidenceSource: topic.source, passage: topic.passage,
        reason: `Bitcoin${inTitle ? " named in the title" : ""} together with ${isD ? `${gov!.matched} as a policy or community subject` : `"${topic.matched}" as the research subject`}, found in the ${label(topic.source)}.`,
        confidence: inTitle && topic.source === "title" ? 0.9 : 0.7,
        wantsFullText: false,
      };
    }

    return {
      status: "needs_review", category: null, topic: null,
      evidenceSource: btcWord.source, passage: btcWord.passage,
      reason: "Mentions Bitcoin but no qualifying subject was identified; cannot tell from the available text whether Bitcoin is the subject or the setting.",
      confidence: 0.35, wantsFullText: !w.fullText,
    };
  }

  // Category C: another network with a stablecoin or Bitcoin connection. It
  // runs after those branches, so it only sees papers that named neither and
  // can only fire on dollarisation.
  const adjacent = has(ADJACENT_CHAIN);
  if (adjacent && dollar) {
    return {
      status: "qualified_adjacent", category: "C",
      topic: "stablecoin settlement on another network",
      evidenceSource: dollar.source, passage: dollar.passage,
      reason: `${adjacent.matched} studied in the context of digital dollarisation, which is the connection Category C requires.`,
      confidence: 0.6, wantsFullText: !w.fullText,
    };
  }

  // Explicit exclusions, now that every inclusion branch has declined. Each
  // names the rule from the brief it fails.
  const otherCoin = has(OTHER_COIN);
  if (otherCoin) {
    return {
      status: "out_of_scope", category: null, topic: null,
      evidenceSource: otherCoin.source, passage: otherCoin.passage,
      reason: `Concerns ${otherCoin.matched}, a different system, with no Bitcoin or stablecoin term anywhere in the available text.`,
      confidence: 0.85, wantsFullText: false,
    };
  }

  const notBtcConsensus = has(NOT_BITCOIN_CONSENSUS);
  if (notBtcConsensus) {
    return {
      status: "out_of_scope", category: null, topic: null,
      evidenceSource: notBtcConsensus.source, passage: notBtcConsensus.passage,
      reason: `Studies ${notBtcConsensus.matched}, which Bitcoin does not use, and names no Bitcoin or stablecoin subject.`,
      confidence: 0.85, wantsFullText: false,
    };
  }

  const defi = has(DEFI_TERM);
  if (defi) {
    return {
      status: "out_of_scope", category: null, topic: null,
      evidenceSource: defi.source, passage: defi.passage,
      reason: `Concerns ${defi.matched} with no stablecoin connection in the available text; the brief excludes unrelated DeFi protocols.`,
      confidence: 0.8, wantsFullText: false,
    };
  }

  const originated = has(BITCOIN_ORIGINATED);
  if (originated) {
    const namesOther = has(ADJACENT_CHAIN);
    if (namesOther) {
      return {
        status: "out_of_scope", category: null, topic: null,
        evidenceSource: namesOther.source, passage: namesOther.passage,
        reason: `Studies ${originated.matched}, a Bitcoin-originated technique, but on ${namesOther.matched} and without naming Bitcoin; the paper identifies its own system and it is not Bitcoin.`,
        confidence: 0.75, wantsFullText: false,
      };
    }
    return {
      status: "needs_review", category: null, topic: null,
      evidenceSource: originated.source, passage: originated.passage,
      reason: `Studies ${originated.matched}, a technique invented for Bitcoin and since adopted elsewhere, without naming Bitcoin or any other system. A person must decide whether the work is about Bitcoin.`,
      confidence: 0.3, wantsFullText: !w.fullText,
    };
  }

  const cbdc = has(CBDC_TERM);
  if (cbdc) {
    return {
      status: "out_of_scope", category: null, topic: null,
      evidenceSource: cbdc.source, passage: cbdc.passage,
      reason: `Studies ${cbdc.matched} with no substantive comparison to Bitcoin or stablecoins. State digital currency is in scope only where that comparison is the research subject.`,
      confidence: 0.8, wantsFullText: !w.fullText,
    };
  }

  const applied = has(APPLIED_DOMAIN);
  if (applied) {
    return {
      status: "out_of_scope", category: null, topic: null,
      evidenceSource: applied.source, passage: applied.passage,
      reason: `An applied study of ${applied.matched} with no Bitcoin or stablecoin connection in the available text.`,
      confidence: 0.8, wantsFullText: false,
    };
  }

  // Nothing qualifying found. An abstract that never mentions the subject is
  // out of scope on evidence; a paper with only a title is unknown.
  if (hasAnyText) {
    return {
      status: "out_of_scope", category: null, topic: null,
      evidenceSource: w.abstract ? "abstract" : "full_text",
      passage: (w.abstract ?? w.fullText ?? "").slice(0, 300).trim() || null,
      reason: "No Bitcoin, stablecoin or qualifying adjacent subject appears anywhere in the title or abstract.",
      confidence: 0.8, wantsFullText: false,
    };
  }

  return {
    status: "needs_review", category: null, topic: null,
    evidenceSource: "none", passage: null,
    reason: "Title only: no abstract is available from OpenAlex and no open copy has been read, so relevance cannot be established either way.",
    confidence: 0, wantsFullText: true,
  };
}

const label = (s: EvidenceSource) =>
  s === "full_text" ? "full text" : s === "none" ? "absence of any text" : s;

function stableTopic(w: WorkText, matched: string): string {
  const t = `${w.title} ${w.abstract ?? ""}`;
  if (/\breserve|attestation|backing|collateral/i.test(t)) return "reserve management and backing";
  if (/depeg|de[- ]peg|run\b|stability/i.test(t))          return "depegging and stability risk";
  if (/remittance|cross[- ]border|payment|settle/i.test(t)) return "payments and settlement";
  if (/regulat|legislat|supervis|polic/i.test(t))           return "regulation and supervision";
  if (/adopt|usage|inclusion|communit/i.test(t))            return "adoption and use";
  if (/launder|illicit|sanction|fraud/i.test(t))            return "illicit finance";
  if (/central bank|monetary|sovereignt|dollari/i.test(t))  return "monetary sovereignty and central banks";
  return `stablecoins (${matched})`;
}

function bitcoinTopic(w: WorkText, matched: string): string {
  const t = `${w.title} ${w.abstract ?? ""}`;
  if (/lightning|payment channel|htlc/i.test(t))            return "Lightning and payment channels";
  if (/privacy|anonym|mixing|deanonymi|tracing/i.test(t))    return "transaction privacy";
  if (/mining|hashrate|difficulty|energy|electricity/i.test(t)) return "mining and energy";
  if (/consensus|fork|double[- ]spend|51%|selfish/i.test(t)) return "consensus and network security";
  if (/wallet|custody|key management|multisig/i.test(t))     return "wallets and custody";
  if (/taproot|script|schnorr|signature|bip/i.test(t))       return "protocol and scripting";
  if (/adoption|remittance|inclusion|unbanked|sovereignt/i.test(t)) return "adoption and sovereignty";
  if (/regulat|polic|legal tender|tax/i.test(t))             return "regulation and policy";
  if (/scaling|scalab|throughput|fee/i.test(t))              return "scaling and fees";
  return `Bitcoin (${matched})`;
}

const govTopic = (matched: string) => `government and community (${matched})`;
