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

export interface Snapshot { contributors: PublishedContributor[]; facets: PublishedFacets }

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

  const recount = (field: "category_ids" | "topic_slugs" | "activity_ids", slug: string) =>
    contributors.filter((c) => (c[field] ?? []).includes(slug)).length;
  const groups = [
    ["categories", "category_ids"], ["topics", "topic_slugs"], ["activities", "activity_ids"],
  ] as const;
  for (const [group, field] of groups) {
    for (const facet of facets?.[group] ?? []) {
      const counted = recount(field, facet.slug);
      if (counted !== facet.count) problems.push(`${group} "${facet.label}": the filter says ${facet.count}, the list has ${counted}`);
    }
  }
  for (const group of ["places", "types", "categories", "activities", "topics"] as const) {
    if (!Array.isArray(facets?.[group])) problems.push(`the ${group} filter is missing`);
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
