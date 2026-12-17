/**
 * Scores how strongly an email address printed in a paper belongs to a named
 * researcher, and says why.
 *
 * The address's local part is decomposed against the name: whole name tokens,
 * truncations, initials, and what is left unexplained. "vmtan" is v + m + tan
 * with nothing left over. Every part of the name is tried in every position, so
 * surname-first names and given-name-only addresses work.
 *
 * Two more signals are added: whether the domain is the one Google Scholar
 * verified for the person, and whether the address sits beside their name in
 * the text. Fuzzy matching is limited to tokens of five letters or more at 80%
 * similarity, and is recorded when it decides the outcome.
 */

export type Basis =
  | "full_name_in_address"   // two or more whole name tokens
  | "name_and_initials"      // one whole token, the rest explained by initials
  | "single_name_token"      // the address is just a first name or a surname
  | "name_with_residue"      // a name token plus letters the name cannot explain
  | "fuzzy_name"             // near-match on a long token decided it
  | "initials_only"          // nothing but initials
  | "domain_and_adjacent"    // no name evidence; verified domain, beside the name
  | "template_in_paper"      // built from "firstname.lastname@…" printed in the paper
  | "adjacent_only";         // beside the name and nothing else

export interface Attribution {
  confidence: number;
  basis: Basis;
  signals: {
    decomposition: string | null; // e.g. "v+m+tan"
    matched: string[];            // whole name tokens found
    residue: string;              // letters the name does not explain
    domainMatch: boolean;         // Scholar-verified domain
    personalDomain: boolean;      // a name token is in the domain itself
    adjacent: boolean;
    fuzzy: boolean;
  };
}

/* Words that are not part of anybody's name, however often Scholar puts
   them in the name field. */
const NOT_A_NAME = new Set([
  "dr", "prof", "professor", "mr", "mrs", "ms", "phd", "ir", "eng", "sir",
  "assoc", "associate", "assistant", "fellow", "ieee", "fieee", "faaia",
  "senior", "member", "nee",
]);

// Department and title prefixes universities put in front of a login: "cshmok"
// is cs + h + mok.
const LOGIN_PREFIX = new Set(["cs", "ee", "ece", "it", "se", "dr", "prof", "csc", "inf"]);

const strip = (s: string) =>
  s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** German transliteration: Köhler writes koehler, Jäger writes jaeger. */
function spellings(raw: string): string[] {
  const lower = raw.toLowerCase();
  const plain = strip(lower).replace(/[^a-z]/g, "");
  const translit = strip(
    lower.replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss"),
  ).replace(/[^a-z]/g, "");
  return translit && translit !== plain ? [plain, translit] : [plain];
}

export interface ParsedName {
  /** Each name token with its accepted spellings. Order preserved, no role assumed. */
  tokens: string[][];
  /** Stand-alone initials, like the M in "Victor M. Tan". */
  initials: string[];
}

export function parseName(raw: string): ParsedName {
  let s = raw.normalize("NFC");
  s = s.replace(/\([^)]*\)|（[^）]*）/g, " ");   // (何德彪), (nee Hirnschall)
  s = s.split(/[,，;；|]/)[0];                   // "Jiguo Yu，Professor, FIEEE, FAAIA"
  const tokens: string[][] = [];
  const initials: string[] = [];
  for (const word of s.split(/[\s.]+/)) {
    for (const part of word.split(/[-‐-―]/)) {    // Pérez-Solà, Chien-Ming
      const forms = spellings(part).filter(Boolean);
      if (!forms.length) continue;
      if (NOT_A_NAME.has(forms[0])) continue;
      if (forms[0].length === 1) { initials.push(forms[0]); continue; }
      tokens.push(forms);
    }
  }
  return { tokens, initials };
}

// Decomposition

interface Piece { kind: "full" | "prefix" | "abbr" | "skip"; text: string; token: number }

const isSubsequence = (needle: string, hay: string) => {
  let i = 0;
  for (const ch of hay) if (ch === needle[i]) i++;
  return i === needle.length;
};

/**
 * Best explanation of `flat` (the local part, letters only) in terms of the
 * name. Whole tokens are worth most, truncations less, initials little, and
 * every unexplained letter costs.
 */
function decompose(flat: string, name: ParsedName): Piece[] {
  // Stand-alone initials become one-letter pseudo-tokens that can only abbreviate.
  const toks = [
    ...name.tokens.map(forms => ({ forms, initialOnly: false })),
    ...name.initials.map(l => ({ forms: [l], initialOnly: true })),
  ];
  const memo = new Map<string, { value: number; pieces: Piece[] }>();

  const best = (pos: number, mask: number): { value: number; pieces: Piece[] } => {
    if (pos >= flat.length) return { value: 0, pieces: [] };
    const key = `${pos}|${mask}`;
    const hit = memo.get(key);
    if (hit) return hit;

    // Leaving a letter unexplained is always possible, and always costs.
    const rest = best(pos + 1, mask);
    let out = { value: rest.value - 1, pieces: [{ kind: "skip" as const, text: flat[pos], token: -1 }, ...rest.pieces] };

    toks.forEach((t, i) => {
      if (mask & (1 << i)) return;
      const next = mask | (1 << i);
      for (const form of t.forms) {
        if (!t.initialOnly && flat.startsWith(form, pos)) {
          const r = best(pos + form.length, next);
          const v = 3 * form.length + r.value;
          if (v > out.value) out = { value: v, pieces: [{ kind: "full", text: form, token: i }, ...r.pieces] };
        }
        if (!t.initialOnly) {
          // A truncation: "alex" for alexander, "chris" for christian.
          for (let k = Math.min(form.length - 1, flat.length - pos); k >= 3; k--) {
            if (flat.startsWith(form.slice(0, k), pos)) {
              const r = best(pos + k, next);
              const v = 1.5 * k + r.value;
              if (v > out.value) out = { value: v, pieces: [{ kind: "prefix", text: form.slice(0, k), token: i }, ...r.pieces] };
              break;
            }
          }
        }
        // An abbreviation: starts with the token's first letter and is a
        // subsequence of it. Two or three letters cover pinyin syllable
        // initials ("lh" for Liehuang).
        const maxK = t.initialOnly ? 1 : Math.min(3, form.length - 1, flat.length - pos);
        for (let k = 1; k <= maxK; k++) {
          const chunk = flat.slice(pos, pos + k);
          if (chunk[0] !== form[0] || !isSubsequence(chunk, form)) continue;
          const r = best(pos + k, next);
          const v = k + r.value;
          if (v > out.value) out = { value: v, pieces: [{ kind: "abbr", text: chunk, token: i }, ...r.pieces] };
        }
      }
    });

    memo.set(key, out);
    return out;
  };

  return best(0, 0).pieces;
}

function levenshtein(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1,
                         d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** Same domain, or one a subdomain of the other: deic.uab.cat and uab.cat. */
export function domainsAgree(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = a.toLowerCase().trim(), y = b.toLowerCase().trim();
  if (!x.includes(".") || !y.includes(".")) return false;   // "No verified email"
  return x === y || x.endsWith("." + y) || y.endsWith("." + x);
}

/** Is the researcher's name within reach of this position in the text? */
export function nameIsNear(text: string, index: number, name: ParsedName, reach = 250): boolean {
  const window = strip(text.slice(Math.max(0, index - reach), index + reach));
  const long = name.tokens.flat().filter(f => f.length >= 4);
  if (long.some(f => new RegExp(`\\b${f}\\b`).test(window))) return true;
  /* Short names need the whole name together: "xia" alone is inside too
     many other words to mean anything. */
  if (name.tokens.length >= 2) {
    const a = name.tokens[0][0], b = name.tokens[name.tokens.length - 1][0];
    return new RegExp(`\\b${a}\\W{0,3}(\\w+\\W{0,3})?${b}\\b|\\b${b}\\W{0,3}${a}\\b`).test(window);
  }
  return false;
}

// The score

export function attribute(
  email: string,
  rawName: string,
  opts: { verifiedDomain?: string | null; adjacent?: boolean } = {},
): Attribution {
  const name = parseName(rawName);
  const [localRaw, domainRaw = ""] = email.split("@");
  const local = strip(localRaw);
  const flat = local.replace(/[^a-z]/g, "");
  const domain = domainRaw.toLowerCase();

  let pieces = decompose(flat, name);

  /* A leading department or title prefix is not unexplained residue,
     provided a whole name token follows it. */
  let prefixNote = "";
  const lead = [];
  for (const p of pieces) { if (p.kind === "skip") lead.push(p.text); else break; }
  if (lead.length && LOGIN_PREFIX.has(lead.join("")) && pieces.some(p => p.kind === "full")) {
    prefixNote = lead.join("") + "·";
    pieces = pieces.slice(lead.length);
  }

  const full    = pieces.filter(p => p.kind === "full");
  const prefix  = pieces.filter(p => p.kind === "prefix");
  const abbr    = pieces.filter(p => p.kind === "abbr");
  const residue = pieces.filter(p => p.kind === "skip").map(p => p.text).join("");
  const explainedLen = pieces.reduce((n, p) => n + p.text.length, 0) || 1;
  const residueRatio = residue.length / explainedLen;
  const abbrTokens = new Set(abbr.map(p => p.token)).size;

  let score = 0;
  let basis: Basis = "adjacent_only";

  if (full.length >= 2) {
    score = residue.length === 0 ? 0.95 : 0.85 * (1 - 0.4 * residueRatio);
    basis = "full_name_in_address";
  } else if (full.length === 1) {
    const L = full[0].text.length;
    if (residue.length === 0 && (abbr.length || prefix.length)) {
      score = L >= 4 ? 0.90 : L === 3 ? 0.84 : 0.70;
      basis = "name_and_initials";
    } else if (residue.length === 0) {
      // The address is exactly one name token: a first name or a surname.
      score = L >= 5 ? 0.78 : L === 4 ? 0.72 : L === 3 ? 0.60 : 0.40;
      basis = "single_name_token";
    } else {
      const base = L >= 5 ? 0.68 : L === 4 ? 0.60 : L === 3 ? 0.45 : 0.20;
      score = base * (1 - 0.5 * residueRatio);
      basis = "name_with_residue";
    }
  } else if (prefix.length && residue.length === 0) {
    score = 0.60;
    basis = "name_and_initials";
  } else if (abbr.length >= 1 && abbrTokens >= 2 && residue.length === 0) {
    // Initials only. Three letters covering the whole name is a common login
    // format and worth something at a verified domain; two letters could be
    // anybody.
    score = flat.length >= 3 ? 0.42 : 0.34;
    basis = "initials_only";
  }

  /* Fuzzy, narrowly. Only long tokens, only a strong resemblance, and only
     for a token the exact pass did not already find. */
  let fuzzy = false;
  const matchedTokenIdx = new Set(full.map(p => p.token));
  const segments = [...new Set([...local.split(/[^a-z]+/), flat])].filter(s => s.length >= 5);
  name.tokens.forEach((forms, i) => {
    if (matchedTokenIdx.has(i)) return;
    for (const form of forms) {
      if (form.length < 5) continue;
      for (const seg of segments) {
        if (seg === form) continue;
        const sim = 1 - levenshtein(seg, form) / Math.max(seg.length, form.length);
        if (sim >= 0.8) {
          const lifted = full.length >= 1 ? 0.88 : 0.66;
          if (lifted > score) { score = lifted; basis = "fuzzy_name"; fuzzy = true; }
        }
      }
    }
  });

  /* A name token in the domain itself: martin@keller.example. The local part
     alone is a first name; the domain supplies the surname. */
  const labels = domain.split(".").slice(0, -1);
  const personalDomain = name.tokens.some((forms, i) =>
    !matchedTokenIdx.has(i) && forms.some(f => f.length >= 5 && labels.includes(f)));
  if (personalDomain && score >= 0.6) { score = Math.max(score, 0.93); basis = "full_name_in_address"; }

  const domainMatch = domainsAgree(domain, opts.verifiedDomain);
  const adjacent = Boolean(opts.adjacent);

  // 0.3, not 0.4, so two-letter initials still count as weak name evidence.
  if (score >= 0.3) {
    if (domainMatch) score += 0.08;
    if (adjacent)    score += 0.04;
  } else {
    // No usable name evidence. "Same institution, beside the name" describes a
    // co-author as well as the researcher, so these scores are only for
    // counting and reporting, never for storing.
    if (domainMatch && adjacent) { score = 0.40; basis = "domain_and_adjacent"; }
    else if (domainMatch)        { score = 0.30; basis = "domain_and_adjacent"; }
    else if (adjacent)           { score = 0.25; basis = "adjacent_only"; }
    else                         { score = 0; }
  }

  return {
    confidence: Math.round(Math.min(score, 0.99) * 100) / 100,
    basis,
    signals: {
      decomposition: pieces.length ? prefixNote + pieces.map(p => p.kind === "skip" ? `(${p.text})` : p.text).join("+") : null,
      matched: full.map(p => p.text),
      residue,
      domainMatch, personalDomain, adjacent, fuzzy,
    },
  };
}
