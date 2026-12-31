/**
 * The published copy of the public map: what goes in it, and the checks a
 * snapshot must pass before it replaces the last one. Kept free of network and
 * disk so the checks can be tested.
 */
import { createHash } from "node:crypto";

export interface PublishedContributor {
  id: string;
  kind: "organization" | "researcher";
  slug: string;
  name: string;
  category_ids?: string[] | null;
  topic_slugs?: string[] | null;
  activity_ids?: string[] | null;
  contributor_type_id?: string | null;
  place_id?: string | null;
  [field: string]: unknown;
}

export interface PublishedFacet { slug: string; label: string; count: number; [field: string]: unknown }

export interface PublishedFacets {
  places: PublishedFacet[];
  types: PublishedFacet[];
  categories: PublishedFacet[];
  activities: PublishedFacet[];
  topics: PublishedFacet[];
}

/** One institution or researcher as the map and the profile pages need it. */
export interface PublishedRecord { id: string; slug: string; name: string; [field: string]: unknown }

/** The columns the public pages use. Nothing else in these tables is asked for or published. */
export const ENTITY_FIELDS = [
  "id", "slug", "name", "category", "type", "country", "headquarters", "latitude", "longitude",
  "description", "tags", "source_links", "founded", "employees", "risk_level", "logo",
];
export const RESEARCHER_FIELDS = [
  "id", "slug", "name", "current_affiliation", "role", "research_focus", "notable_papers",
  "source_links", "country", "city", "entity_id",
];

/** The rest of a profile page: who is affiliated with which institution, and the papers visitors may see. */
export interface PublishedAffiliation { id: string; researcher_id: string; entity_id: string; [field: string]: unknown }
export interface PublishedWork { id: string; title: string; [field: string]: unknown }
export interface PublishedWorkAuthor { work_id: string; researcher_id: string; [field: string]: unknown }

export const AFFILIATION_FIELDS = ["id", "researcher_id", "entity_id", "role", "started_on", "ended_on", "is_primary"];
export const WORK_FIELDS = ["id", "title", "url", "review_status", "abstract", "venue", "published_on"];
export const WORK_AUTHOR_FIELDS = ["work_id", "researcher_id", "author_order"];

/**
 * What members add to the pages: how many marked something as of interest,
 * the comments visitors may read, and the verified responses to papers.
 * Any of the three may be empty.
 */
export interface PublishedInterest { subject_type: string; subject_id: string; [field: string]: unknown }
export interface PublishedComment { id: string; subject_type: string; subject_id: string; [field: string]: unknown }
export interface PublishedResponse { id: string; work_id: string; status: string; [field: string]: unknown }

export const INTEREST_FIELDS = ["subject_type", "subject_id", "interest_count"];
export const COMMENT_FIELDS = [
  "id", "subject_type", "subject_id", "body", "relationship", "relationship_detail", "created_at",
  "author_name", "author_is_pseudonymous",
];
export const RESPONSE_FIELDS = [
  "id", "work_id", "response_title", "response_url", "response_venue", "response_kind", "published_on",
  "status", "on_map_work_id", "created_at",
];

export interface PlaceRow { id: string; parent_id: string | null; kind: string; slug: string }

/** The three fixed lists the submit form chooses from. */
export interface PublishedVocabularyEntry { id: string; label: string; [field: string]: unknown }
export interface PublishedVocabulary {
  contributorTypes: PublishedVocabularyEntry[];
  categories: PublishedVocabularyEntry[];
  activities: PublishedVocabularyEntry[];
}

export const VOCABULARY_FIELDS = ["id", "label", "description", "color"];
/** The home page's "recent contributions". The view also holds the member's id, which is not asked for. */
export const ACTIVITY_FIELDS = ["kind", "ref_id", "actor_name", "title", "subtype", "occurred_at", "target_id"];
export const ACTIVITY_SHOWN = 6;

export interface PlaceRegionRow { region_id: string; place_id: string }

export interface Snapshot {
  contributors: PublishedContributor[];
  facets: PublishedFacets;
  /** For each place in the place filter, the ids of the places it covers. */
  places: Record<string, string[]>;
  /** Institutions, for the map and their profile pages. */
  entities: PublishedRecord[];
  /** Researchers, for the map and their profile pages. */
  researchers: PublishedRecord[];
  affiliations: PublishedAffiliation[];
  /** In title order, which the profile pages rely on. */
  works: PublishedWork[];
  work_authors: PublishedWorkAuthor[];
  interest: PublishedInterest[];
  /** Newest first, which the pages rely on. */
  comments: PublishedComment[];
  responses: PublishedResponse[];
  vocabulary: PublishedVocabulary;
  /** The newest few contributions, for the home page. May be empty. */
  activity: Record<string, unknown>[];
}

/** Everything a page can show interest in or comments on, as `kind:id`. A profile is an `entity` or a `researcher`, a paper a `work`. */
export function subjectsShown(snapshot: Pick<Snapshot, "contributors" | "works">): Set<string> {
  return new Set([
    ...snapshot.contributors.map((c) => `${c.kind === "organization" ? "entity" : "researcher"}:${c.id}`),
    ...(snapshot.works ?? []).map((w) => `work:${w.id}`),
  ]);
}

/**
 * The snapshot without interest, comments or responses attached to something
 * the pages do not show, such as a paper held back after members reacted to it.
 */
export function onlyShownSubjects(snapshot: Snapshot): Snapshot {
  const shown = subjectsShown(snapshot);
  const about = (r: { subject_type: string; subject_id: string }) => shown.has(`${r.subject_type}:${r.subject_id}`);
  return {
    ...snapshot,
    interest: snapshot.interest.filter(about),
    comments: snapshot.comments.filter(about),
    responses: snapshot.responses.filter((r) => shown.has(`work:${r.work_id}`)),
  };
}

/**
 * What choosing a place in the filter covers. A region covers its listed
 * members; a continent or country covers itself and everything beneath it.
 * Mirrors public.place_ids_for() in the database, so the directory can filter
 * by place without asking it.
 */
export function placeIdsBySlug(places: PlaceRow[], regions: PlaceRegionRow[], slugs: string[]): Record<string, string[]> {
  const bySlug = new Map(places.map((p) => [p.slug, p]));
  const children = new Map<string, string[]>();
  for (const p of places) if (p.parent_id) children.set(p.parent_id, [...(children.get(p.parent_id) ?? []), p.id]);

  const covered = (slug: string): string[] => {
    const place = bySlug.get(slug);
    if (!place) return [];
    if (place.kind === "region") return regions.filter((r) => r.region_id === place.id).map((r) => r.place_id);
    const ids: string[] = [];
    for (let queue = [place.id]; queue.length; ) {
      const id = queue.shift()!;
      ids.push(id);
      queue.push(...(children.get(id) ?? []));
    }
    return ids;
  };
  return Object.fromEntries(slugs.map((slug) => [slug, covered(slug).sort()]));
}

/** Fields the database returns to visitors that only the admin screens use. They stay out of the files. */
const INTERNAL_FIELDS = ["needs_review"];

/** The list as it is published: the database's rows without the internal fields. */
export function forPublication(rows: PublishedContributor[]): PublishedContributor[] {
  return rows.map((row) => Object.fromEntries(Object.entries(row).filter(([field]) => !INTERNAL_FIELDS.includes(field))) as PublishedContributor);
}

/** Field names that must never appear in a published file, whatever the database returns. */
const PRIVATE_FIELD = /email|phone|password|token|secret|submitter|ip_address|review_note|recommended_by|reviewed_by/i;

/** Every path in `value` whose field name looks private, such as `contributors[3].email`. */
export function privateFields(value: unknown, at = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((item, i) => privateFields(item, `${at}[${i}]`));
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) => {
    const here = at ? `${at}.${key}` : key;
    return PRIVATE_FIELD.test(key) ? [here] : privateFields(inner, here);
  });
}

/**
 * Reasons this snapshot must not be published. Empty means it may.
 *
 * The filter counts are checked against the list itself: the directory shows
 * both, so a snapshot where they disagree would show numbers that do not add up.
 */
export function problemsIn(snapshot: Snapshot): string[] {
  const problems: string[] = [];
  const { contributors, facets } = snapshot;

  if (!Array.isArray(contributors) || contributors.length === 0) return ["the list of contributors is empty"];

  const seen = new Set<string>();
  for (const c of contributors) {
    if (!c.id || !c.slug || !c.name) problems.push(`an entry is missing its id, slug or name: ${JSON.stringify(c).slice(0, 80)}`);
    if (c.kind !== "organization" && c.kind !== "researcher") problems.push(`${c.name}: unknown kind "${String(c.kind)}"`);
    const key = `${c.kind}:${c.id}`;
    if (seen.has(key)) problems.push(`${c.name}: listed twice`);
    seen.add(key);
  }

  const disagree = (group: string, facet: PublishedFacet, counted: number) => {
    if (counted !== facet.count) problems.push(`${group} "${facet.label}": the filter says ${facet.count}, the list has ${counted}`);
  };
  const recount = (field: "category_ids" | "topic_slugs" | "activity_ids", slug: string) =>
    contributors.filter((c) => (c[field] ?? []).includes(slug)).length;
  const groups = [
    ["categories", "category_ids"], ["topics", "topic_slugs"], ["activities", "activity_ids"],
  ] as const;
  for (const [group, field] of groups) {
    for (const facet of facets?.[group] ?? []) disagree(group, facet, recount(field, facet.slug));
    // A profile page labels these from the filter, so one the filter lacks would vanish from the page.
    const listed = new Set((facets?.[group] ?? []).map((f) => f.slug));
    const unlisted = contributors.filter((c) => (c[field] ?? []).some((slug) => !listed.has(slug))).length;
    if (unlisted && Array.isArray(facets?.[group])) problems.push(`${group}: ${unlisted} ${unlisted === 1 ? "entry carries" : "entries carry"} one the filter does not list`);
  }
  for (const facet of facets?.types ?? []) {
    disagree("types", facet, contributors.filter((c) => c.contributor_type_id === facet.slug).length);
  }
  for (const facet of facets?.places ?? []) {
    const covered = snapshot.places?.[facet.slug];
    if (!covered) { problems.push(`places "${facet.label}": no list of the places it covers`); continue; }
    disagree("places", facet, contributors.filter((c) => !!c.place_id && covered.includes(c.place_id)).length);
  }
  for (const group of ["places", "types", "categories", "activities", "topics"] as const) {
    if (!Array.isArray(facets?.[group])) problems.push(`the ${group} filter is missing`);
  }

  // The map and the directory must show the same institutions and researchers.
  const records = [
    ["institutions", "organization", snapshot.entities, ENTITY_FIELDS],
    ["researchers", "researcher", snapshot.researchers, RESEARCHER_FIELDS],
  ] as const;
  for (const [label, kind, rows, allowed] of records) {
    if (!Array.isArray(rows) || rows.length === 0) { problems.push(`the list of ${label} for the map is empty`); continue; }
    const ids = new Set(rows.map((r) => String(r.id)));
    if (ids.size !== rows.length) problems.push(`${label} for the map: an entry is listed twice`);
    for (const r of rows) {
      if (!r.id || !r.slug || !r.name) problems.push(`${label} for the map: an entry is missing its id, slug or name`);
      const extra = Object.keys(r).filter((field) => !allowed.includes(field));
      if (extra.length) problems.push(`${label} for the map: unexpected field ${extra.join(", ")}`);
    }
    const listed = contributors.filter((c) => c.kind === kind).map((c) => String(c.id));
    const missing = listed.filter((id) => !ids.has(id)).length;
    if (missing || listed.length !== ids.size) {
      problems.push(`${label}: the directory lists ${listed.length}, the map has ${ids.size}, and ${missing} of the directory's are not on the map`);
    }
  }

  // Affiliations and papers must point at entries the directory lists, or a profile page would link nowhere.
  const idsOf = (kind: string) => new Set(contributors.filter((c) => c.kind === kind).map((c) => String(c.id)));
  const institutions = idsOf("organization"), people = idsOf("researcher");
  const lists = [
    ["affiliations", snapshot.affiliations, AFFILIATION_FIELDS],
    ["papers", snapshot.works, WORK_FIELDS],
    ["authors of papers", snapshot.work_authors, WORK_AUTHOR_FIELDS],
  ] as const;
  for (const [label, rows, allowed] of lists) {
    if (!Array.isArray(rows) || rows.length === 0) { problems.push(`the list of ${label} is empty`); continue; }
    const extra = new Set(rows.flatMap((r) => Object.keys(r).filter((field) => !allowed.includes(field))));
    if (extra.size) problems.push(`${label}: unexpected field ${[...extra].join(", ")}`);
  }
  const affiliations = snapshot.affiliations ?? [], works = snapshot.works ?? [], authors = snapshot.work_authors ?? [];
  const adrift = affiliations.filter((a) => !people.has(String(a.researcher_id)) || !institutions.has(String(a.entity_id))).length;
  if (adrift) problems.push(`affiliations: ${adrift} point at a researcher or institution the directory does not list`);
  const workIds = new Set(works.map((w) => w.id));
  if (workIds.size !== works.length) problems.push("papers: one is listed twice");
  if (works.some((w) => !w.id || !w.title)) problems.push("papers: one is missing its id or title");
  const orphaned = authors.filter((a) => !workIds.has(a.work_id) || !people.has(String(a.researcher_id))).length;
  if (orphaned) problems.push(`authors of papers: ${orphaned} point at a paper or researcher that is not published`);

  // What members added: only the allowed columns, only verified responses, only about something the pages show.
  const shown = subjectsShown(snapshot);
  const added = [
    ["interest counts", snapshot.interest, INTEREST_FIELDS, (r: any) => `${r.subject_type}:${r.subject_id}`],
    ["comments", snapshot.comments, COMMENT_FIELDS, (r: any) => `${r.subject_type}:${r.subject_id}`],
    ["responses to papers", snapshot.responses, RESPONSE_FIELDS, (r: any) => `work:${r.work_id}`],
  ] as const;
  for (const [label, rows, allowed, subject] of added) {
    if (!Array.isArray(rows)) { problems.push(`the list of ${label} is missing`); continue; }
    const extra = new Set(rows.flatMap((r) => Object.keys(r).filter((field) => !allowed.includes(field))));
    if (extra.size) problems.push(`${label}: unexpected field ${[...extra].join(", ")}`);
    const astray = rows.filter((r) => !shown.has(subject(r))).length;
    if (astray) problems.push(`${label}: ${astray} about something the pages do not show`);
  }
  const unverified = (snapshot.responses ?? []).filter((r) => r.status !== "verified").length;
  if (unverified) problems.push(`responses to papers: ${unverified} not verified`);

  // The submit form cannot work without its lists, so an empty one is refused.
  for (const group of ["contributorTypes", "categories", "activities"] as const) {
    const rows = snapshot.vocabulary?.[group];
    if (!Array.isArray(rows) || rows.length === 0) { problems.push(`the submit form's list of ${group} is empty`); continue; }
    if (rows.some((r) => !r.id || !r.label)) problems.push(`the submit form's ${group}: an entry is missing its id or label`);
    const extra = new Set(rows.flatMap((r) => Object.keys(r).filter((field) => !VOCABULARY_FIELDS.includes(field))));
    if (extra.size) problems.push(`the submit form's ${group}: unexpected field ${[...extra].join(", ")}`);
  }
  if (!Array.isArray(snapshot.activity)) problems.push("the list of recent contributions is missing");
  else {
    const extra = new Set(snapshot.activity.flatMap((a) => Object.keys(a).filter((field) => !ACTIVITY_FIELDS.includes(field))));
    if (extra.size) problems.push(`recent contributions: unexpected field ${[...extra].join(", ")}`);
  }

  for (const where of privateFields(snapshot)) problems.push(`private field in the output: ${where}`);
  return problems;
}

export function countsOf(contributors: PublishedContributor[]) {
  const organizations = contributors.filter((c) => c.kind === "organization").length;
  const researchers = contributors.filter((c) => c.kind === "researcher").length;
  return { organizations, researchers, total: contributors.length };
}

/** The files of one snapshot, and the manifest that lists them with a checksum each. */
export function filesOf(snapshot: Snapshot, generatedAt: string): Record<string, string> {
  const files: Record<string, string> = {
    "contributors.json": JSON.stringify(snapshot.contributors),
    "facets.json": JSON.stringify(snapshot.facets),
    "places.json": JSON.stringify(snapshot.places),
    "entities.json": JSON.stringify(snapshot.entities),
    "researchers.json": JSON.stringify(snapshot.researchers),
    "affiliations.json": JSON.stringify(snapshot.affiliations),
    "works.json": JSON.stringify(snapshot.works),
    "work_authors.json": JSON.stringify(snapshot.work_authors),
    "interest.json": JSON.stringify(snapshot.interest),
    "comments.json": JSON.stringify(snapshot.comments),
    "responses.json": JSON.stringify(snapshot.responses),
    "vocabulary.json": JSON.stringify(snapshot.vocabulary),
    "activity.json": JSON.stringify(snapshot.activity),
  };
  const listing = Object.fromEntries(
    Object.entries(files).map(([name, text]) => [
      name,
      { bytes: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex") },
    ]),
  );
  files["manifest.json"] = JSON.stringify(
    { format: 1, generated_at: generatedAt, counts: countsOf(snapshot.contributors), files: listing },
    null,
    2,
  );
  return files;
}

/** True for a key that carries more authority than a visitor: the publisher must never run with one. */
export function isPrivilegedKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;
  const payload = key.split(".")[1];
  if (!payload) return false;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).role === "service_role";
  } catch {
    return false;
  }
}
