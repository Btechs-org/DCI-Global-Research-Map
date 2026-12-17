import { classify } from "./scope-rules";
const cases: [string, string | null][] = [
  // Earlier misses, with the kind each should land in.
  ["Making Smart Contracts Smarter", "smart_contract_security"],
  ["Under-optimized smart contracts devour your money", "smart_contract_security"],
  ["GASOL: Gas Analysis and Optimization for Ethereum Smart Contracts", "smart_contract_security"],
  ["A survey on the security of blockchain systems", "bitcoin_protocol"],
  ["A survey on privacy protection in blockchain system", "bitcoin_protocol"],
  ["A Survey on Zero-Knowledge Proof in Blockchain", "bitcoin_protocol"],
  ["Towards Post-Quantum Blockchain: A Review on Blockchain Cryptography Resistant to Quantum Computing Attacks", "bitcoin_protocol"],
  ["A Survey on Blockchain Interoperability: Past, Present, and Future Trends", "bitcoin_protocol"],
  // A title whose only protocol evidence is the word "scalable" does not
  // qualify.
  ["A Scalable Blockchain Based Digital Rights Management System.", "enterprise_blockchain"],
  ["SCOOP: Scalable On-Chain-Off-Chain Storage in Blockchain-Based Decentralized Identity for Cyber-Physical-Social Systems", "NOT bitcoin_protocol"],
  ["Afgjort: A Partially Synchronous Finality Layer for Blockchains", "bitcoin_protocol"],
  ["Perceived Benefit and Risk as Multidimensional Determinants of Bitcoin Use: A Quantitative Exploratory Study", "bitcoin_adoption"],

  // Expected to abstain. These are real protocol research, but the only
  // evidence in their favour is "bitcoin" in the title, which the commentary
  // below shares. A person reads the abstention pile and can admit them by
  // hand. A rule that starts claiming these is almost certainly claiming the
  // commentary too.
  ["Bitcoin", null],
  ["SoK: Research Perspectives and Challenges for Bitcoin and Cryptocurrencies", null],
  ["Is Bitcoin a Decentralized Currency?", null],
  ["CoinShuffle: Practical Decentralized Coin Mixing for Bitcoin", null],
  ["Decentralization in Bitcoin and Ethereum Networks", null],
  ["Bitcoin over Tor isn't a Good Idea", null],
  ["The Bitcoin P2P Network", null],

  // Must stay out: commentary and overview, not research findings.
  ["Bitcoin: Economics, Technology, and Governance", null],
  ["A History of Bitcoin", null],
  ["Bitcoin's academic pedigree", null],
  ["Aleksander Berentsen Recommends \u201cBitcoin: A Peer-to-Peer Electronic Cash System\u201d by Satoshi Nakamoto", null],
  ["Does twitter predict Bitcoin?", "market_econometrics"],
  ["Equilibrium Bitcoin Pricing", "market_econometrics"],
  ["Bitcoin price prediction using ARIMA model", "market_econometrics"],
  ["An Equilibrium Valuation of Bitcoin and Decentralized Network Assets", "market_econometrics"],
  ["Momentum or reversal: Which is the appropriate third factor for cryptocurrencies?", "market_econometrics"],
  ["Decentralized Finance: On Blockchain- and Smart Contract-Based Financial Markets", "defi"],
  // Must not be claimed by the econometrics rule (the "Efficient" trap).
  ["An Efficient NIZK Scheme for Privacy-Preserving Transactions Over Account-Model Blockchain", "NOT market_econometrics"],
  ["Efficient Zero-Knowledge Contingent Payments in Cryptocurrencies Without Scripts", "NOT market_econometrics"],
  ["GEM^2-Tree: A Gas-Efficient Structure for Authenticated Range Queries in Blockchain", "NOT market_econometrics"],
  // Must not be pulled out of enterprise by the protocol rule.
  ["A New Sustainable Interchain Design on Transport Layer for Blockchain", "NOT enterprise_blockchain"],
  ["EduCTX: A Blockchain-Based Higher Education Credit Platform", "enterprise_blockchain"],
  ["Blockchain-Based Secure Maternal Health Risk Prediction Using Machine Learning", "enterprise_blockchain"],
  ["AI-Enabled Blockchain-Based Access Control for Malicious Attacks Detection and Mitigation in IoE", "enterprise_blockchain"],
  // Title evidence outranks abstract evidence. The first three carry a domain
  // word only in the abstract. The last two carry one in the title, so they are
  // applications and stay excluded.
  ["QUIC Bitcoin: Fast and Secure Peer-to-Peer Payments and Payment Channels", "bitcoin_protocol"],
  ["Bitcoin over Tor: a security and privacy analysis of the network", "bitcoin_protocol"],
  ["Edge Computing and Lightning Network Empowered Secure Food Supply Management", "NOT bitcoin_protocol"],
  ["A mobile energy trading scheme based on Lightning Network", "NOT bitcoin_protocol"],
  ["LRCoin: Leakage-Resilient Cryptocurrency Based on Bitcoin for Data Trading in IoT", "NOT bitcoin_protocol"],

  // Regression guards: the originals still work.
  ["A smart contract system for security of payment of construction contracts", "enterprise_blockchain"],
  ["Off-chain state channels in the energy domain", "enterprise_blockchain"],
  ["Taproot and the future of Bitcoin scripting", "bitcoin_protocol"],
  ["Multifractal analysis of the Bitcoin market", "market_econometrics"],
  ["Stablecoin depeg risk and reserve composition", "stablecoin"],
  ["Retail CBDC design in the digital euro project", "cbdc"],
];
let pass = 0, fail = 0;
for (const [title, want] of cases) {
  const got = classify(title, null);
  const neg = want?.startsWith("NOT ");
  const target = neg ? want!.slice(4) : want;
  const ok = neg ? got.kind !== target : got.kind === target;
  if (ok) { pass++; }
  else {
    fail++;
    console.log(`FAIL  want ${want}  got ${got.kind ?? "(abstained)"}  [${got.evidence}]\n      ${title}`);
  }
}
console.log(`\n${pass} passed, ${fail} failed`);
