/**
 * Find corresponding-author email addresses in the researchers' own papers.
 *
 *   npm run contacts:extract -- --dry-run      report, write nothing
 *   npm run contacts:extract                   apply
 *   npm run contacts:extract -- --limit 20     first 20 researchers
 *   npm run contacts:extract -- --all          include researchers who already have an address
 *
 * This collects personal data. It reads only open-access copies of papers these
 * researchers wrote. Every row keeps its source URL and the surrounding text.
 * Nothing is written to a public table, marked verified, or sent.
 *
 * Attribution is graded in lib/email-attribution.ts. An address with no name
 * evidence is never stored: "same institution, same author block, different
 * name" is a co-author.
 *
 * Needs `pdftotext` for PDFs (brew install poppler); without it, landing pages
 * only.
 */
import { config } from "dotenv";
import { resolve as resolvePath } from "path";
import { writeFileSync, unlinkSync, mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { execFileSync } from "child_process";
import { openAlexMailto } from "./lib/openalex";
config({ path: resolvePath(process.cwd(), ".env.local") });
config({ path: resolvePath(process.cwd(), ".env") });
import { newClient } from "./lib/db";
import { attribute, parseName, nameIsNear, domainsAgree, type Attribution } from "./lib/email-attribution";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const ALL = args.includes("--all");
const LIMIT = (() => { const i = args.indexOf("--limit"); return i >= 0 ? Number(args[i + 1]) : null; })();

/** Below this nothing is stored. See the scorer for why 0.5 and not lower. */
const STORE_AT = 0.5;
/** Stop reading further papers for a researcher once an address this good is found. */
const GOOD_ENOUGH = 0.9;
const PAPERS_PER_RESEARCHER = 4;
const POLITE_MS = 1200;
const UA = `DCI-Global-Research-Map/1.0 (mailto:${openAlexMailto()})`;

const havePdftotext = (() => {
  try { execFileSync("which", ["pdftotext"], { stdio: "pipe" }); return true; }
  catch { return false; }
})();

/* Publishers, services and role accounts. Each has turned up in a paper. */
const NOT_AN_AUTHOR =
  /@(elsevier|springer|springernature|wiley|tandf|taylorandfrancis|sagepub|mdpi|frontiersin|hindawi|plos|ieee|acm|iacr|arxiv|researchgate|academia\.edu|doi|crossref|copyright|rightslink|example)\.|^(no-?reply|noreply|donotreply|info|support|help|admin|webmaster|editor|editorial|office|permissions|rights|subscriptions|sales|privacy|abuse|postmaster|contact|journals?)@/i;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

// "firstname.lastname@inf.ethz.ch" printed as an instruction. Following it is
// allowed, but the result is labelled as constructed and capped below anything
// actually printed.
const TEMPLATE_LOCAL = /^(first|firstname|forename|given|givenname|name)[._-](last|lastname|surname|family|familyname)$/i;

function normalise(text: string): string {
  return text
    /* NFKC folds PDF ligatures: "ﬁ" is one glyph in the file and two
       letters in every address containing "fi". */
    .normalize("NFKC")
    .replace(/\s*\(\s*at\s*\)\s*|\s*\[\s*at\s*\]\s*/gi, "@")
    .replace(/\s*\(\s*dot\s*\)\s*|\s*\[\s*dot\s*\]\s*/gi, ".")
    .replace(/\s+@\s+/g, "@")
    // Grouped addresses, {alice, bob, carol}@uni.edu, are common in author
    // blocks and invisible to an address regex because a brace precedes the @.
    .replace(/[{\[(]\s*([A-Za-z0-9._%+\-\s,;|]{1,200}?)\s*[}\])]\s*@\s*([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g,
      (_m, inner: string, domain: string) =>
        inner.split(/[\s,;|]+/).filter(Boolean).map(l => `${l}@${domain}`).join(" "));
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "*/*" },
      signal: AbortSignal.timeout(25_000),
      redirect: "follow",
    });
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") ?? "").toLowerCase();

    if (type.includes("pdf")) {
      if (!havePdftotext) return null;
      const dir = mkdtempSync(join(tmpdir(), "dci-"));
      const f = join(dir, "p.pdf");
      writeFileSync(f, Buffer.from(await res.arrayBuffer()));
      try {
        // First six pages: addresses are on page one or in a footnote near it.
        return execFileSync("pdftotext", ["-q", "-f", "1", "-l", "6", f, "-"],
          { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
      } finally { try { unlinkSync(f); } catch {} }
    }
    if (type.includes("html") || type.includes("xml") || type.includes("text")) {
      return (await res.text())
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
        .replace(/&amp;/gi, "&");
    }
    return null;
  } catch { return null; }
}

interface Found { email: string; a: Attribution; url: string; kind: string; snippet: string }

async function main() {
  const db = newClient();
  await db.connect();

  console.log(havePdftotext
    ? "pdftotext found: PDFs and landing pages will both be read"
    : "pdftotext NOT found: landing pages only. Install poppler to read PDFs.");
  if (DRY) console.log("dry run — nothing will be written");

  const people = (await db.query<{ scholar_id: string; name: string; email_domain: string | null }>(
    `SELECT sr.scholar_id, pr.name, sr.email_domain
       FROM research_staging.imported_researchers ir
       JOIN research_staging.scholar_researchers sr USING (scholar_id)
       JOIN public.researchers pr ON pr.id = ir.researcher_id
      ${ALL ? "" : `WHERE NOT EXISTS (
        SELECT 1 FROM research_staging.researcher_contact c
         WHERE c.scholar_id = sr.scholar_id)`}
      ORDER BY sr.in_scope_works DESC NULLS LAST
      ${LIMIT ? `LIMIT ${Number(LIMIT)}` : ""}`)).rows;

  console.log(`researchers to look up: ${people.length}\n`);

  let read = 0, failed = 0, circumstantial = 0, weak = 0;
  const kept: { name: string; f: Found }[] = [];
  const nothing: string[] = [];

  for (const p of people) {
    const name = parseName(p.name);
    const best = new Map<string, Found>();

    const targets = (await db.query<{ url: string; kind: string }>(
      `SELECT COALESCE(e.pdf_url, e.landing_page_url) AS url,
              CASE WHEN e.pdf_url IS NOT NULL THEN 'paper_pdf' ELSE 'paper_landing' END AS kind
         FROM research_staging.openalex_authorships a
         JOIN research_staging.openalex_works w USING (openalex_id)
         JOIN research_staging.work_evidence e USING (openalex_id)
        WHERE a.scholar_id = $1
          AND COALESCE(e.is_oa, false)
          AND COALESCE(e.pdf_url, e.landing_page_url) IS NOT NULL
        ORDER BY w.publication_year DESC NULLS LAST, w.cited_by_count DESC NULLS LAST
        LIMIT ${PAPERS_PER_RESEARCHER}`, [p.scholar_id])).rows;

    for (const t of targets) {
      await new Promise(r => setTimeout(r, POLITE_MS));
      const raw = await fetchText(t.url);
      if (!raw) { failed++; continue; }
      read++;
      const text = normalise(raw);

      for (const m of text.matchAll(EMAIL)) {
        let email = m[0].replace(/[.,;:]+$/, "");
        if (NOT_AN_AUTHOR.test(email)) continue;
        const idx = m.index ?? 0;
        const [local, domain] = email.split("@");
        let a: Attribution;

        if (TEMPLATE_LOCAL.test(local) && name.tokens.length >= 2) {
          // Only at the researcher's own verified domain: the template
          // describes that institution's authors.
          if (!domainsAgree(domain, p.email_domain)) continue;
          const first = name.tokens[0], last = name.tokens[name.tokens.length - 1];
          email = `${first[first.length - 1]}.${last[last.length - 1]}@${domain}`;
          a = { confidence: 0.6, basis: "template_in_paper",
                signals: { decomposition: `${local} → ${email.split("@")[0]}`, matched: [], residue: "",
                           domainMatch: true, personalDomain: false, adjacent: false, fuzzy: false } };
        } else {
          a = attribute(email, p.name, {
            verifiedDomain: p.email_domain,
            adjacent: nameIsNear(text, idx, name),
          });
        }

        if (a.confidence < STORE_AT) {
          if (a.basis === "domain_and_adjacent" || a.basis === "adjacent_only") circumstantial++;
          else if (a.confidence > 0) weak++;
          continue;
        }
        const key = email.toLowerCase();
        const prev = best.get(key);
        if (!prev || a.confidence > prev.a.confidence) {
          best.set(key, { email, a, url: t.url, kind: t.kind,
            snippet: text.slice(Math.max(0, idx - 110), idx + 110).replace(/\s+/g, " ").trim() });
        }
      }
      if ([...best.values()].some(f => f.a.confidence >= GOOD_ENOUGH)) break;
    }

    if (!best.size) { nothing.push(p.name); continue; }

    for (const f of best.values()) {
      kept.push({ name: p.name, f });
      if (!DRY) {
        await db.query(
          `INSERT INTO research_staging.researcher_contact
             (scholar_id, email, source_kind, source_url, evidence_snippet,
              match_basis, confidence, signals)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (scholar_id, email) DO UPDATE
             SET source_kind = EXCLUDED.source_kind, source_url = EXCLUDED.source_url,
                 evidence_snippet = EXCLUDED.evidence_snippet,
                 match_basis = EXCLUDED.match_basis, confidence = EXCLUDED.confidence,
                 signals = EXCLUDED.signals, found_at = now()
           /* A row a person verified is theirs; and a re-run only replaces a
              score with a better one. */
           WHERE researcher_contact.verified_at IS NULL
             AND COALESCE(researcher_contact.confidence, 0) < EXCLUDED.confidence`,
          [p.scholar_id, f.email, f.kind, f.url, f.snippet, f.a.basis, f.a.confidence,
           JSON.stringify(f.a.signals)]);
      }
    }
  }

  // Best first, with the evidence beside each one.
  kept.sort((x, y) => y.f.a.confidence - x.f.a.confidence);
  console.log("conf  basis                  how it reads              researcher → address");
  for (const { name, f } of kept) {
    const flags = [f.a.signals.domainMatch ? "verified-domain" : "", f.a.signals.fuzzy ? "fuzzy" : ""]
      .filter(Boolean).join(",");
    console.log(` ${f.a.confidence.toFixed(2)} ${f.a.basis.padEnd(22)} ${(f.a.signals.decomposition ?? "—").slice(0, 24).padEnd(25)} ` +
                `${name.slice(0, 26)} → ${f.email}${flags ? `  [${flags}]` : ""}`);
  }

  const byBasis = new Map<string, number>();
  for (const { f } of kept) byBasis.set(f.a.basis, (byBasis.get(f.a.basis) ?? 0) + 1);
  const people_with = new Set(kept.map(k => k.name)).size;

  console.log(`\nsources read:               ${read}`);
  console.log(`could not be read:          ${failed}  (paywalled, blocked, or not text)`);
  console.log(`researchers with an address: ${people_with} of ${people.length}`);
  console.log(`addresses kept:             ${kept.length}${DRY ? " (would be)" : ""}`);
  for (const [k, v] of [...byBasis].sort((a, b) => b[1] - a[1])) console.log(`    ${k.padEnd(22)} ${v}`);
  console.log(`not kept, no name evidence: ${circumstantial}  (co-authors' addresses, mostly)`);
  console.log(`not kept, too weak:         ${weak}`);
  if (nothing.length) {
    console.log(`\nnothing found for ${nothing.length}: ${nothing.slice(0, 12).join("; ")}${nothing.length > 12 ? "; …" : ""}`);
    console.log("the contact worksheet still has their ORCID and Scholar profile.");
  }
  console.log("\nNothing is verified and nothing has been sent.");

  await db.end();
}

main().catch(e => { console.error(e); process.exit(1); });
