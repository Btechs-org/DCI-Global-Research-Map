/**
 * npm run publish:data [-- <folder>]
 *
 * Writes the public map to plain files, with a manifest that lists them. It
 * reads the database as the `publisher` role when SUPABASE_PUBLISHER_KEY is
 * set (sql/phase-t-1-publisher-role.sql, npm run publisher:key), and otherwise
 * exactly as a visitor's browser does, with the public key. Either way it can
 * read only the public map, so nothing else can end up in a file. It refuses
 * to run with any stronger key.
 *
 * The snapshot is checked before anything is written (script/lib/publication.ts).
 * A snapshot that fails is not written, so the previous files stay in place.
 * Default folder: published/ (not committed).
 */
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { config } from "dotenv";
import {
  ACTIVITY_FIELDS, ACTIVITY_SHOWN, AFFILIATION_FIELDS, COMMENT_FIELDS, countsOf, ENTITY_FIELDS, filesOf,
  forPublication, INTEREST_FIELDS, isPrivilegedKey, onlyShownSubjects, placeIdsBySlug, problemsIn, RESEARCHER_FIELDS,
  RESPONSE_FIELDS, WORK_AUTHOR_FIELDS, WORK_FIELDS,
  type PlaceRegionRow, type PlaceRow, type PublishedAffiliation, type PublishedComment, type PublishedContributor,
  type PublishedFacets, type PublishedInterest, type PublishedRecord, type PublishedResponse,
  type PublishedVocabularyEntry, type PublishedWork, type PublishedWorkAuthor, type Snapshot,
} from "./lib/publication";
import { roleOf } from "./lib/publisher-key";

config({ path: resolve(process.cwd(), ".env.local"), quiet: true });

const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
const folder = resolve(process.cwd(), process.argv[2] || "published");

function stop(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

if (!url || !key) stop("SUPABASE_URL and SUPABASE_ANON_KEY (or their VITE_ names) must be set, in the environment or .env.local.");
if (isPrivilegedKey(key)) stop("This is a service-role or secret key. The publisher only runs with the public key, so it can only read what a visitor can.");

// The public key always identifies the project. The publisher's own key, when there is one, says who is asking.
const publisherKey = process.env.SUPABASE_PUBLISHER_KEY || "";
if (publisherKey && roleOf(publisherKey) !== "publisher") {
  stop("SUPABASE_PUBLISHER_KEY is not a key for the publisher role. Make one with: npm run -s publisher:key");
}
const asking = { apikey: key, Authorization: `Bearer ${publisherKey || key}` };

/** One database function, called the way the website calls it. */
async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { ...asking, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  }).catch((e: Error) => stop(`Could not reach the database at ${new URL(url).host}: ${e.message}. Nothing was published.`));
  if (!response.ok) stop(`${name} answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
  return (await response.json()) as T;
}

/**
 * Every row of one public table, view or function result that a visitor may read. The database returns
 * at most a set number of rows per request, so this asks again from where the
 * last answer stopped until an answer comes back empty. `order` must put the
 * rows in one fixed order, or pages could overlap, and for a function it may
 * only name columns that are also asked for. `atMost` stops after that many rows.
 */
async function table<T>(name: string, columns: string, order: string, atMost = Infinity): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const limit = Number.isFinite(atMost) ? `&limit=${atMost - rows.length}` : "";
    const response = await fetch(`${url}/rest/v1/${name}?select=${columns}&order=${order}&offset=${rows.length}${limit}`, {
      headers: asking,
    }).catch((e: Error) => stop(`Could not reach the database at ${new URL(url).host}: ${e.message}. Nothing was published.`));
    if (!response.ok) stop(`${name} answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
    const page = (await response.json()) as T[];
    rows.push(...page);
    if (page.length === 0 || rows.length >= atMost) return rows;
  }
}

const facets = await rpc<PublishedFacets>("contributor_facets");
const vocabulary = (name: string, columns = "id,label,description") =>
  table<PublishedVocabularyEntry>(name, columns, "sort_order,id");
const snapshot: Snapshot = onlyShownSubjects({
  // The same call the directory makes with no filter chosen.
  contributors: forPublication(await rpc<PublishedContributor[]>("search_contributors", {
    p_search: null, p_kind: null, p_place: null, p_type: null,
    p_categories: null, p_activities: null, p_topics: null,
  })),
  facets,
  places: placeIdsBySlug(
    await table<PlaceRow>("places", "id,parent_id,kind,slug", "id"),
    await table<PlaceRegionRow>("place_regions", "region_id,place_id", "region_id,place_id"),
    (facets.places ?? []).map((p) => p.slug),
  ),
  // Only the columns the pages use, in the order the pages show them.
  entities: await table<PublishedRecord>("entities", ENTITY_FIELDS.join(","), "name,id"),
  researchers: await table<PublishedRecord>("researchers", RESEARCHER_FIELDS.join(","), "name,id"),
  affiliations: await table<PublishedAffiliation>("affiliations", AFFILIATION_FIELDS.join(","), "created_at,id"),
  // Only papers a visitor may see: the database holds back the rest from this key.
  works: await table<PublishedWork>("works", WORK_FIELDS.join(","), "title,id"),
  work_authors: await table<PublishedWorkAuthor>("work_authors", WORK_AUTHOR_FIELDS.join(","), "work_id,researcher_id"),
  interest: await table<PublishedInterest>("interest_counts", INTEREST_FIELDS.join(","), "subject_type,subject_id"),
  // Two functions that return, for every subject at once, what a visitor can already read one page at a time
  // (sql/phase-s-1-publish-comments-and-responses.sql). Newest first, as the pages show them.
  comments: await table<PublishedComment>("rpc/published_comments", COMMENT_FIELDS.join(","), "created_at.desc,id"),
  responses: await table<PublishedResponse>("rpc/published_rebuttals", RESPONSE_FIELDS.join(","), "created_at.desc,id"),
  // What the submit form chooses from, in the order the form lists it.
  vocabulary: {
    contributorTypes: await vocabulary("contributor_types"),
    categories: await vocabulary("research_categories"),
    activities: await vocabulary("activities", "id,label,description,color"),
  },
  activity: await table<Record<string, unknown>>("activity_public", ACTIVITY_FIELDS.join(","), "occurred_at.desc,ref_id", ACTIVITY_SHOWN),
});

const problems = problemsIn(snapshot);
if (problems.length) {
  console.error(`✗ Not published. ${problems.length} problem${problems.length === 1 ? "" : "s"}:`);
  for (const p of problems.slice(0, 20)) console.error(`  - ${p}`);
  process.exit(1);
}

const files = filesOf(snapshot, new Date().toISOString());
await mkdir(folder, { recursive: true });
for (const [name, text] of Object.entries(files)) {
  // Write beside the target, then swap, so a reader never sees half a file.
  await writeFile(join(folder, `${name}.tmp`), text);
  await rename(join(folder, `${name}.tmp`), join(folder, name));
}

const counts = countsOf(snapshot.contributors);
console.log(`✓ Published ${counts.total} entries (${counts.organizations} institutions, ${counts.researchers} researchers) to ${folder}, reading as ${publisherKey ? "the publisher" : "a visitor"}`);
for (const [name, text] of Object.entries(files)) console.log(`  ${name.padEnd(20)} ${(Buffer.byteLength(text) / 1024).toFixed(1)} kB`);
