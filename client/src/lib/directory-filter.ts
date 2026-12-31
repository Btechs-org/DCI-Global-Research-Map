/**
 * The directory's filters, applied to the published list in the browser. This
 * is a port of public.search_contributors() in the database and must give the
 * same entries in the same order, so a visitor sees no difference when the
 * directory stops asking the database.
 */
import type { Contributor, ContributorFilters } from "./taxonomy";

/**
 * Postgres `text ILIKE pattern`: case-insensitive, `%` is any run of characters,
 * `_` is any one character, and a backslash makes the next character literal.
 */
function ilike(text: string | null | undefined, pattern: string): boolean {
  if (text == null) return false;
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "\\" && i + 1 < pattern.length) source += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (ch === "%") source += "[\\s\\S]*";
    else if (ch === "_") source += "[\\s\\S]";
    else source += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`, "iu").test(text);
}

const overlaps = (have: string[] | null | undefined, want: string[] | undefined) =>
  !want?.length || (have ?? []).some((value) => want.includes(value));

/**
 * `rows` must be in the order the database returns them with no filter (by
 * name), because filtering keeps that order. `places` says which places each
 * place in the filter covers; a place that is not in it matches nothing.
 */
export function filterContributors(
  rows: Contributor[],
  places: Record<string, string[]>,
  f: ContributorFilters = {},
): Contributor[] {
  const search = f.search?.trim() || null;
  const covered = f.place ? new Set(places[f.place] ?? []) : null;

  const kept = rows.filter((c) =>
    (!f.kind || c.kind === f.kind) &&
    (!f.type || c.contributor_type_id === f.type) &&
    overlaps(c.category_ids, f.categories) &&
    overlaps(c.activity_ids, f.activities) &&
    overlaps(c.topic_slugs, f.topics) &&
    (!covered || (!!c.place_id && covered.has(c.place_id))) &&
    (!search ||
      ilike(c.name, `%${search}%`) ||
      ilike(c.description, `%${search}%`) ||
      (c.topic_labels ?? []).some((label) => ilike(label, `%${search}%`))),
  );

  // An entry whose whole name is the search comes first; the rest keep their order.
  if (!search) return kept;
  return [...kept.filter((c) => ilike(c.name, search)), ...kept.filter((c) => !ilike(c.name, search))];
}
