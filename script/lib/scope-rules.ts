/**
 * Relevance rules, applied to a work's title and abstract. Every decision
 * returns the phrase it matched on.
 *
 * Order matters: specific kinds are tested before general ones. A work that
 * mentions the field but matches no rule returns null and goes to adjudication,
 * never to unrelated.
 *
 * The econometrics rule deliberately does not match bare "price", "market" or
 * "returns": a catch-all would hide what the rules failed to understand.
 */
export type ScopeKind =
  | "bitcoin_protocol" | "bitcoin_adoption" | "stablecoin" | "cbdc"
  | "smart_contract_security" | "market_econometrics" | "enterprise_blockchain"
  | "defi"
  | "unrelated";

/** Imported into the map. Mirrors scope_kinds.disposition = 'in'. */
export const IN_SCOPE_KINDS: ScopeKind[] =
  ["bitcoin_protocol", "bitcoin_adoption", "stablecoin", "cbdc", "smart_contract_security"];

/**
 * Classified, but not on the map: enterprise blockchain, crypto market
 * econometrics and DeFi. A work keeps its scope_kind; whether a kind is on the
 * map is one row in research_staging.scope_kinds. The name is kept because
 * other scripts import it; OFF_MAP_KINDS is the accurate one.
 */
export const DEFERRED_KINDS: ScopeKind[] =
  ["market_econometrics", "enterprise_blockchain", "defi"];

export const OFF_MAP_KINDS = DEFERRED_KINDS;

export interface ScopeCall {
  kind: ScopeKind | null;      // null = rules abstained, needs adjudication
  evidence: string;
  confidence: number;
}

// No trailing word boundary, so plurals match ("stablecoins").
const SUBJECT = /\b(bitcoin|stablecoin|cryptocurrenc|crypto-?asset|blockchain|ethereum|lightning network|cbdc|central bank digital|distributed ledger)/i;

// Method words of empirical finance. Tested before the protocol rules: an
// econometrics paper on mining energy mentions proof-of-work in passing, and
// the method is what tells the two apart.
const ECON_METHOD =
  /\b(multifractal|\bgarch\b|copula|equicorrelation|co-?jump|tail depend|long memory|structural break|herding|safe[- ]haven|price discover|asset pricing|spillover|connectedness|cross-correlation|granger causal|volatility clustering|value[- ]at[- ]risk)/i;

/* Terms that place a paper at the protocol layer no matter what else it
   says. None of these appear in a finance time-series paper by accident. */
const PROTOCOL_TERM =
  /\b(taproot|utxo|coinjoin|segwit|schnorr|proof[- ]of[- ]work|proof[- ]of[- ]stake|nakamoto consensus|mempool|payment channel|atomic swap|memory[- ]hard|zcash|zerocash|monero|mimblewimble|selfish mining|eclipse attack|double[- ]spend|51% attack|chain analysis|deanonymi|block propagation)/i;

// Framing phrases every applied blockchain paper uses, so they need a mechanism
// word alongside.
const PROTOCOL_FRAMING =
  /\b(decentralized blockchain|permissionless blockchain|public blockchain)/i;

// Domains that mark a paper as an application, tested ahead of the protocol
// rules. Only domains unambiguously outside finance and bitcoin: "electric
// vehicles" turns up in mining energy papers.
const ENTERPRISE_DOMAIN =
  /\b(hyperledger|permissioned blockchain|consortium blockchain|supply chain|internet of (things|vehicles)|\biot\b|iiot|\buav\b|unmanned aerial|drone|e-?health|health record|electronic health|telesurgery|telemedicine|smart grid|energy (trading|domain)|vehicular|vehicle network|agricultur|land registr|e-?voting|digital twin|construction (contract|industry|project)|mobile edge|edge computing|cloud (computing|storage)|federated learning|wireless network|physical unclonable|\bpuf\b|\b[56]g\b|device authentication)/i;

// Mechanism words that corroborate the generic word "bitcoin", which every
// finance paper contains. Bare "secur", "transaction" and "fee" match
// securities, transaction costs and fees, so they appear only as protocol
// collocations.
const PROTOCOL_MECHANISM =
  /\b(protocol|consensus|(strong|eventual) consistency|mining|miner|privacy|anonym|wallet|key management|script|fork|node|(bitcoin|lightning|peer-to-peer|overlay) network|network (topology|propagation|layer)|propagation|malleabilit|scalab|scaling|throughput|latency|transaction (fee|graph|propagation|malleab)|confirmation time|fee (market|estimation)|block (size|reward)|\bsecure\b|\bsecurity\b|attack|illicit|illegal activit|money launder|forensic|tracing|cryptographic)/i;

// Adoption words specific enough to trust beside the broader subject. "policy"
// and "regulation" are in the weaker list below.
const ADOPTION_STRONG =
  /\b(adoption|remittance|financial inclusion|unbanked|merchant acceptance|el salvador|dollariz)/i;

// Runs against the title only. "policy" is absent: "economic policy
// uncertainty" is the most common phrase in crypto-finance econometrics.
const ADOPTION_WEAK =
  /\b(merchant|sovereignt|developing (countr|econom)|capital control|regulat|ban on|household|communit|informal econom)/i;

// Second pass: rules appended after the originals, so they only claim works the
// first pass abstained on. The list is exclusive on purpose: a wrongly admitted
// paper dilutes the map unseen, a wrongly held one sits in the abstention pile
// where it is read. Every rule below is anchored, not generous.

// Applied-security domains the first enterprise list missed, tested before the
// protocol rule below. Bare "transport", "recommendation" and "authenticat" are
// absent: each matched protocol or cryptography papers.
const ENTERPRISE_DOMAIN_2 =
  /\b(internet of energy|\bioe\b|wireless sensor|sensor network|consumer electronics|higher education|academic (transcript|record|credential)|e-?learning|certificate verification|medical|health ?care|health (risk|data|record|monitor|information|insurance)|public health|m-?health|patient|clinical|diagnos|outsourced data|cloud storage|data sharing in (the )?cloud|counterfeit|fake product|threat intelligence|smart (home|building|manufactur|farming|tourism)|industry 4\.0|intellectual property|copyright|food|pharmaceutic|logistic|shipping|transportation|public transport|intelligent transport|metaverse|\bnft\b|non-?fungible|web3|recommender system|recommendation system|e-?government|public se(ctor|rvice)|crowdfunding|insurance|agri-?food|water (supply|management|quality)|waste management|carbon (credit|trading|emission)|charit|donation|humanitarian|refugee|identity management|decentrali[sz]ed identity|self[- ]sovereign identity|cyber[- ]physical|digital rights management|access control)/i;

/* Both enterprise lists together. Used as a disqualifier rather than a
   classifier: see the hoisted bitcoin rule in the table below. */
const ENTERPRISE_ANY = new RegExp(
  `${ENTERPRISE_DOMAIN.source}|${ENTERPRISE_DOMAIN_2.source}`, "i");

// What a smart-contract paper does when it is not announcing a vulnerability.
// "gas" is safe only because the rule already requires a smart-contract subject
// in the title.
const SC_ANALYSIS =
  /\b(analys|analyz|detect|tool|fuzz|symbolic execution|static analysis|\bgas\b|optimiz|empirical study|measurement|taxonom|surve|smarter|defect|anti-?pattern|code smell|clone|testing|benchmark|invariant|semantic|compil|bytecode|decompil|upgradeab|front[- ]run|sandwich|\bmev\b|ponzi|phishing|scam|fraud|illicit)/i;

// Protocol mechanisms for a paper that says "blockchain" and never "bitcoin".
// Much narrower than PROTOCOL_MECHANISM: bare "security", "attack", "privacy",
// "node", "scalable" and "scaling" are absent because applied papers use them.
// The adjacency forms ("security of blockchain") are kept.
const CHAIN_MECHANISM =
  /\b(consensus (protocol|algorithm|mechanism)|nakamoto|\bbft\b|byzantine fault|proof[- ]of[- ](work|stake|space|authority)|sybil|selfish mining|fork choice|finality|sharding|light client|block propagation|block (size|interval|reward)|mempool|throughput|layer[- ]?2|off[- ]chain|state channel|payment channel|atomic swap|cross[- ]chain|interoperab|zero[- ]knowledge|zk-?(snark|stark|rollup)|post[- ]quantum|quantum[- ](resistant|resilient)|anonymity network|coin (mixing|mixer|join)|tumbler|deanonymi|chain analysis|double[- ]spend|51%|eclipse attack|ddos|incentive compatib|mining pool|hash ?rate|difficulty adjustment|utxo|merkle|threshold signature|multisig|wallet|(secur|privacy|anonym|threat|attack surface)\w*( \w+)? (of|in|for) (the )?blockchain|blockchain (secur|privacy|anonym))/i;

// Price research the first econometrics list missed ("predict", "bitcoin
// pricing"). Every term is anchored to a price, return or market subject: a
// bare efficiency term matched "Efficient" in cryptography titles.
const ECON_PRICE_2 =
  /\b((bitcoin|crypto\w*|coin|token) (price|return|pricing|valuation)|price (change|trend|movement|formation|dynamic)? ?prediction|predict\w* (bitcoin|crypto)|pricing model|asset pricing|equilibrium (bitcoin )?(pricing|valuation)|valuation of (bitcoin|crypto)|return predictab|excess return|market (micro)?structure|day[- ]of[- ]the[- ]week|momentum (or|and) revers|investor (attention|sentiment)|(twitter|social media|market) sentiment|sentiment (analysis|index)|\barima\b|speculat|diversification benefit)/i;

// Decentralized finance, off the map by decision. Placed after the
// smart-contract rules, so a DeFi paper about an exploit stays in scope as
// security research.
const DEFI_TERM =
  /\b(defi\b|decentrali[sz]ed finance|automated market maker|\bamm\b|yield farming|liquidity (pool|mining)|flash loan|\bdex\b|decentrali[sz]ed exchange|lending protocol)/i;

// Studies of who uses it and why. "governance", "economics" and "history" are
// absent: they are survey and commentary words.
const ADOPTION_EXTRA =
  /\b(adopt|accept|usage|intention to use|willingness|percei|motivation|behaviou?r|attitude|awareness|trust in|financial inclusion|remittance|unbanked|literacy|user stud)/i;

const RULES: {
  kind: ScopeKind;
  needs: RegExp;
  and?: RegExp;
  conf: number;
  // Match against the title alone: the subject of a paper is in its title, what
  // it merely mentions is in its abstract.
  strictTitle?: boolean;
  // Scope the corroborating word to the title while the subject term may appear
  // anywhere. Protocol papers name their mechanism in the title even when they
  // do not say "bitcoin".
  andWhere?: "title";
  /**
   * A disqualifier: the rule does not fire if this matches. Lets a rule claim a
   * paper on title evidence without a domain word in the abstract overruling
   * it.
   */
  not?: RegExp;
  notWhere?: "title";
}[] = [
  { kind: "stablecoin",
    needs: /\b(stablecoin|stable-coin|\busdt\b|\busdc\b|\btether\b|\blibra\b|\bdiem\b|dollariz|currency substitution)/i,
    strictTitle: true, conf: 0.9 },

  { kind: "cbdc",
    needs: /\b(cbdc|central bank digital currenc|retail digital currenc|digital euro|digital yuan|e-cny|wholesale digital currenc)/i,
    strictTitle: true, conf: 0.9 },

  /* Before the protocol rules: the method gives the paper away. */
  { kind: "market_econometrics", needs: ECON_METHOD, conf: 0.8 },

  // Hoisted above the enterprise rule so title evidence outranks abstract
  // evidence: ENTERPRISE_DOMAIN reads the abstract too. The disqualifier stands
  // this rule aside when the title itself carries a domain word.
  { kind: "bitcoin_protocol",
    needs: /\b(bitcoin|lightning network|stablecoin)/i,
    and: PROTOCOL_MECHANISM, andWhere: "title",
    not: ENTERPRISE_ANY, notWhere: "title",
    strictTitle: true, conf: 0.8 },

  /* Likewise: the domain gives it away. */
  { kind: "enterprise_blockchain", needs: ENTERPRISE_DOMAIN, conf: 0.8 },

  /* Before adoption, so "mempool policy" is not read as policy research. */
  { kind: "bitcoin_protocol", needs: PROTOCOL_TERM, conf: 0.85 },

  { kind: "bitcoin_adoption",
    needs: /\b(bitcoin|lightning network|cryptocurrenc|crypto-?asset)/i,
    and: ADOPTION_STRONG, andWhere: "title", conf: 0.85 },

  { kind: "bitcoin_adoption",
    needs: /\b(bitcoin|lightning network)/i,
    and: ADOPTION_WEAK, strictTitle: true, conf: 0.8 },

  { kind: "bitcoin_protocol",
    needs: /\b(bitcoin|lightning network)/i,
    and: PROTOCOL_MECHANISM, andWhere: "title", conf: 0.8 },

  { kind: "bitcoin_protocol",
    needs: PROTOCOL_FRAMING, and: PROTOCOL_MECHANISM, conf: 0.75 },

  // strictTitle: "smart contract" beside "secur" anywhere matched most
  // enterprise-blockchain papers, so the paper must announce the subject in its
  // title.
  { kind: "smart_contract_security",
    needs: /\b(smart contract|solidity|ethereum|\bevm\b|decentralized finance|\bdefi\b)/i,
    and: /\b(secur|vulnerab|attack|verif|audit|formal|exploit|reentran|bug|flash loan|oracle manipulat)/i,
    strictTitle: true, conf: 0.8 },

  { kind: "enterprise_blockchain",
    needs: /\b(hyperledger|permissioned blockchain|consortium blockchain|supply chain|internet of (things|vehicles)|\biot\b|iiot|\buav\b|unmanned aerial|drone|healthcare|e-?health|health record|electronic health|smart grid|energy trading|vehicular|vehicles|agricultur|traceabilit|digital twin|land registr|e-?voting)/i,
    conf: 0.8 },

  /* Last. Everything it matches goes to the deferred bucket, so a wrong
     call here holds a paper for review rather than importing it. */
  { kind: "market_econometrics",
    needs: /\b(volatilit|hedg|safe[- ]haven|price discover|asset pricing|portfolio|spillover|bubble|herding|forecast|garch|co-?movement|connectedness|co-?jump|jump together|multifractal|quantile|tail depend|tail risk|trading rule|trading strateg|return predictab|equicorrelation|contagion|interdependen|interrelationship|explosiv|copula|arbitrage|intraday|long memory|structural break|liquidit|futures|stock market|equity (market|investment|fund)|commodit|exchange rate|foreign exchange|risk aversion|investor (attention|sentiment)|market (shock|trend)|systemic risk|financial (stress|asset)|macroeconomic|monetary polic|\bfomc\b|uncertaint|anomal|carbon footprint|environmental attention|cybercrimin|(market|informational|asymmetric|weak[- ]form) efficien|efficienc\w* (of|in) (bitcoin|crypto))/i,
    conf: 0.75 },

  // second pass. Appended, so these only ever claim abstentions.

  // First among the new rules: the domain gives the paper away.
  { kind: "enterprise_blockchain", needs: ENTERPRISE_DOMAIN_2, conf: 0.75 },

  { kind: "smart_contract_security",
    needs: /\b(smart contract|solidity|ethereum|\bevm\b)/i,
    and: SC_ANALYSIS, strictTitle: true, conf: 0.75 },

  { kind: "bitcoin_protocol",
    needs: /\bblockchain/i, and: CHAIN_MECHANISM,
    strictTitle: true, conf: 0.75 },

  /* Before the bitcoin catch-all, so a price paper is read as price
     research rather than as protocol research. */
  { kind: "market_econometrics", needs: ECON_PRICE_2, strictTitle: true, conf: 0.7 },

  { kind: "defi", needs: DEFI_TERM, strictTitle: true, conf: 0.75 },

  // Adoption research that names its subject in the title. There is
  // deliberately no rule admitting a bitcoin-titled paper on the title alone:
  // it claimed commentary and overviews, which belong in the abstention pile.
  { kind: "bitcoin_adoption",
    needs: /\b(bitcoin|stablecoin|lightning network)/i,
    and: ADOPTION_EXTRA, andWhere: "title", conf: 0.6 },
];

export function classify(title: string, abstract: string | null): ScopeCall {
  const text = `${title} ${abstract ?? ""}`;

  for (const r of RULES) {
    const hay = r.strictTitle ? title : text;
    const m = r.needs.exec(hay);
    if (!m) continue;
    // Checked before `and`, so a disqualified rule costs one test.
    if (r.not && r.not.test(r.notWhere === "title" ? title : hay)) continue;
    if (r.and) {
      const m2 = r.and.exec(r.andWhere === "title" ? title : hay);
      if (!m2) continue;
      return { kind: r.kind, evidence: `${m[0].toLowerCase()} + ${m2[0].toLowerCase()}`, confidence: r.conf };
    }
    return { kind: r.kind, evidence: m[0].toLowerCase(), confidence: r.conf };
  }

  // Mentions the field but fits no rule: a judgement call, not a reject.
  const s = SUBJECT.exec(text);
  if (s) return { kind: null, evidence: `mentions "${s[0].toLowerCase()}", no rule matched`, confidence: 0 };

  return { kind: "unrelated", evidence: "no subject term present", confidence: 0.7 };
}

/** OpenAlex ships abstracts as a position index, not as text. */
export function reconstructAbstract(inv: Record<string, number[]> | null | undefined): string | null {
  if (!inv) return null;
  const slots: string[] = [];
  for (const [word, positions] of Object.entries(inv)) {
    for (const p of positions) slots[p] = word;
  }
  const out = slots.filter(Boolean).join(" ").trim();
  return out.length ? out.slice(0, 4000) : null;
}
