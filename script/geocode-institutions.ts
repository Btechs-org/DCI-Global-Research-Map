/**
 * Resolve where the eligible researchers are, from OpenAlex institution
 * records, so they are not all placed on country centroids.
 *
 *   npx tsx script/geocode-institutions.ts --dry-run   report, write nothing
 *   npx tsx script/geocode-institutions.ts             apply
 *   npx tsx script/geocode-institutions.ts --refetch   ignore the cache
 *
 * Institution ids are looked up 50 to a request and go through the budget
 * ledger.
 *
 * It will not place a researcher at an institution whose name disagrees with
 * the workbook's affiliation: OpenAlex records the last known institution,
 * which may be a previous employer. A weak agreement is recorded and held.
 */
import { config } from "dotenv";
import { resolve as resolvePath } from "path";
config({ path: resolvePath(process.cwd(), ".env.local") });
config({ path: resolvePath(process.cwd(), ".env") });
import { newClient } from "./lib/db";
import { OpenAlexClient, openAlexMailto, BudgetExhausted, CostAnomaly, tokenOverlap } from "./lib/openalex";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const REFETCH = args.includes("--refetch");

/* Stored ids are full URLs; the filter wants the bare key. */
const shortId = (u: string | null | undefined): string | null =>
  !u ? null : (u.match(/\b(I\d+)\b/)?.[1] ?? null);

// How far the workbook's affiliation and OpenAlex's institution name must agree
// to be the same place (see tokenOverlap). Below 0.3 the id is almost certainly
// a former employer.
const PLACE_AT = 0.6;
const REVIEW_AT = 0.3;

const BATCH = 50;   // OpenAlex OR-filter ceiling

interface OAInstitution {
  id: string;
  display_name?: string;
  ror?: string;
  type?: string;
  country_code?: string;
  geo?: {
    city?: string; region?: string; country?: string;
    latitude?: number; longitude?: number;
  };
}

interface Row {
  scholar_id: string;
  name: string;
  affiliation_raw: string | null;
  openalex_institution_id: string | null;
}

async function main() {
  const db = newClient();
  await db.connect();

  const today = new Date().toISOString().slice(0, 10);
  await db.query(
    `INSERT INTO research_staging.api_budget (provider, budget_date, daily_limit_usd)
     VALUES ('openalex', $1, 1.00) ON CONFLICT (provider, budget_date) DO NOTHING`, [today]);
  const b = (await db.query<{ cost_usd: string; requests_made: number; daily_limit_usd: string; safety_margin: string }>(
    `SELECT cost_usd, requests_made, daily_limit_usd, safety_margin
       FROM research_staging.api_budget WHERE provider='openalex' AND budget_date=$1`, [today])).rows[0];

  const client = new OpenAlexClient({
    apiKey: process.env.OPENALEX_API_KEY,
    mailto: openAlexMailto(),
    budget: { limitUsd: Number(b.daily_limit_usd), safetyMargin: Number(b.safety_margin),
              spentUsd: Number(b.cost_usd), requests: b.requests_made },
  });

  const people = (await db.query<Row>(
    `SELECT scholar_id, name, affiliation_raw, openalex_institution_id
       FROM research_staging.scholar_researchers
      WHERE eligible
      ORDER BY name`)).rows;

  console.log(`eligible researchers: ${people.length}`);

  /* Which institutions still need looking up. */
  const wanted = new Set<string>();
  for (const p of people) {
    const id = shortId(p.openalex_institution_id);
    if (id) wanted.add(id);
  }
  const cached = new Set<string>(
    REFETCH ? [] :
    (await db.query<{ openalex_institution_id: string }>(
      `SELECT openalex_institution_id FROM research_staging.institution_geo`)).rows
      .map(r => r.openalex_institution_id));
  const todo = [...wanted].filter(id => !cached.has(id));

  console.log(`distinct institutions: ${wanted.size}   cached: ${wanted.size - todo.length}   to fetch: ${todo.length}`);
  console.log(`budget today: $${client.budget.spentUsd.toFixed(4)} of $${client.ceilingUsd.toFixed(2)}`);
  console.log(`requests this will need: ${Math.ceil(todo.length / BATCH)}\n`);

  let fetched = 0, missing: string[] = [], stopped: string | null = null;

  // Held in memory as well as written, so --dry-run can report the placement it
  // would produce.
  const live = new Map<string, OAInstitution>();

  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    try {
      const res = await client.get<OAInstitution>("/institutions", {
        filter: `openalex_id:${batch.join("|")}`,
        "per-page": BATCH,
      });

      // A short batch must be reported: OpenAlex answers a filter it cannot
      // parse with HTTP 200 and an empty list, which reads like "no geography".
      const got = new Set((res.results ?? []).map(x => shortId(x.id)).filter(Boolean) as string[]);
      for (const id of batch) if (!got.has(id)) missing.push(id);

      for (const inst of res.results ?? []) {
        const id = shortId(inst.id);
        if (!id) continue;
        live.set(id, inst);
        if (!DRY) {
          await db.query(
            `INSERT INTO research_staging.institution_geo
               (openalex_institution_id, display_name, country_code, country_name,
                city, region, latitude, longitude, ror, inst_type, fetched_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
             ON CONFLICT (openalex_institution_id) DO UPDATE
               SET display_name=EXCLUDED.display_name, country_code=EXCLUDED.country_code,
                   country_name=EXCLUDED.country_name, city=EXCLUDED.city,
                   region=EXCLUDED.region, latitude=EXCLUDED.latitude,
                   longitude=EXCLUDED.longitude, ror=EXCLUDED.ror,
                   inst_type=EXCLUDED.inst_type, fetched_at=now()`,
            [id, inst.display_name ?? null, inst.country_code ?? null,
             inst.geo?.country ?? null, inst.geo?.city ?? null, inst.geo?.region ?? null,
             inst.geo?.latitude ?? null, inst.geo?.longitude ?? null,
             inst.ror ?? null, inst.type ?? null]);
        }
        fetched++;
      }
    } catch (err) {
      if (err instanceof BudgetExhausted || err instanceof CostAnomaly) {
        stopped = err.message; break;
      }
      throw err;
    }
  }

  console.log(`institutions fetched: ${fetched}${DRY ? " (not written, dry run)" : ""}`);
  if (missing.length) {
    console.log(`\n${missing.length} institution id(s) asked for and not returned — unverified, NOT "no geography":`);
    for (const id of missing.slice(0, 20)) console.log(`  · ${id}`);
    if (missing.length > 20) console.log(`  … and ${missing.length - 20} more`);
  }
  if (stopped) console.log(`\nstopped: ${stopped}`);

  // decide placement
  const geo = new Map<string, { display_name: string | null; city: string | null; lat: number | null; lon: number | null }>();
  for (const g of (await db.query<{ openalex_institution_id: string; display_name: string | null; city: string | null; latitude: number | null; longitude: number | null }>(
    `SELECT openalex_institution_id, display_name, city, latitude, longitude
       FROM research_staging.institution_geo`)).rows) {
    geo.set(g.openalex_institution_id,
      { display_name: g.display_name, city: g.city, lat: g.latitude, lon: g.longitude });
  }
  // Whatever this run fetched, written or not. In a dry run these are the only
  // rows there are.
  for (const [id, inst] of live) {
    geo.set(id, {
      display_name: inst.display_name ?? null,
      city: inst.geo?.city ?? null,
      lat: inst.geo?.latitude ?? null,
      lon: inst.geo?.longitude ?? null,
    });
  }

  const tally = new Map<string, number>();
  const weak: string[] = [];
  let written = 0;

  for (const p of people) {
    const id = shortId(p.openalex_institution_id);
    const g = id ? geo.get(id) : undefined;

    let status: string;
    let overlap: number | null = null;

    // Three different problems: no_institution is a gap in the workbook;
    // lookup_failed is a fetch to retry, not a fact about the researcher.
    if (!id)                                 status = "no_institution";
    else if (!g)                             status = "lookup_failed";
    else if (g.lat == null || g.lon == null) status = "no_geo";
    else {
      overlap = Number(tokenOverlap(p.affiliation_raw ?? "", g.display_name ?? "").toFixed(3));
      status = overlap >= PLACE_AT ? "placed"
             : overlap >= REVIEW_AT ? "weak_match"
             : "name_mismatch";
      if (status !== "placed") {
        weak.push(`  ${overlap.toFixed(2)}  ${p.name}\n        workbook: ${p.affiliation_raw ?? "—"}\n        openalex: ${g.display_name ?? "—"}`);
      }
    }

    tally.set(status, (tally.get(status) ?? 0) + 1);

    if (!DRY) {
      const place = status === "placed" && g;
      await db.query(
        `INSERT INTO research_staging.researcher_placement
           (scholar_id, openalex_institution_id, affiliation_overlap, status,
            city, latitude, longitude, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7, now())
         ON CONFLICT (scholar_id) DO UPDATE
           SET openalex_institution_id = EXCLUDED.openalex_institution_id,
               affiliation_overlap     = EXCLUDED.affiliation_overlap,
               status                  = EXCLUDED.status,
               city                    = EXCLUDED.city,
               latitude                = EXCLUDED.latitude,
               longitude               = EXCLUDED.longitude,
               updated_at              = now()
         /* A placement somebody decided by hand is never overwritten by a
            refetch. decided_by is the marker, and this is the only thing
            protecting a manual correction from the next run. */
         WHERE researcher_placement.decided_by IS NULL`,
        [p.scholar_id, id, overlap, status,
         place ? g!.city : null, place ? g!.lat : null, place ? g!.lon : null]);
      written++;
    }
  }

  console.log("\nplacement:");
  for (const [k, v] of [...tally.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${k.padEnd(16)} ${v}`);
  }

  if (weak.length) {
    console.log(`\n${weak.length} researcher(s) whose workbook affiliation disagrees with the OpenAlex institution.`);
    console.log("Held rather than placed: OpenAlex records a last known institution, so a");
    console.log("disagreement usually means the person moved and the workbook is right.\n");
    for (const w of weak.slice(0, 25)) console.log(w);
    if (weak.length > 25) console.log(`\n  … and ${weak.length - 25} more`);
  }

  /* Written whether or not this was a dry run: a dry run still makes real
     requests, and the ledger is what stops the next one. */
  await db.query(
    `UPDATE research_staging.api_budget
        SET cost_usd=$2, requests_made=$3
      WHERE provider='openalex' AND budget_date=$1`,
    [today, client.budget.spentUsd, client.budget.requests]);

  console.log(`\nrequests: ${client.budget.requests}   spent today: $${client.budget.spentUsd.toFixed(4)} of $${client.ceilingUsd.toFixed(2)}`);
  console.log(DRY
    ? "\ndry run — nothing written. The placement above is what a real run would record."
    : `\nplacement rows written: ${written}`);
  console.log("\nnext: select * from research_staging.researcher_import_preview where ready_to_import;");

  await db.end();
}

main().catch(e => { console.error(e); process.exit(1); });
