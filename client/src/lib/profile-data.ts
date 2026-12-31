/**
 * The parts of a page worked out from the published files: who is affiliated
 * with whom, how an entry is classified, its papers, and what members added
 * (interest, comments, responses to papers). Each
 * function names the database query it mirrors, so a page shows the same from
 * the files as from the database. Kept free of network so it can be tested.
 */
import type { CommentRow, RebuttalRow, SubjectKind, WorkRow } from "./participation";
import type { Contributor, ContributorKind, Facets } from "./taxonomy";

export interface AffiliationRow {
  id: string;
  researcher_id: string;
  entity_id: string;
  role: string | null;
  started_on: string | null;
  ended_on: string | null;
  is_primary: boolean;
}

export interface PublishedWork {
  id: string;
  title: string;
  url: string | null;
  review_status: WorkRow["review_status"];
  abstract: string | null;
  venue: string | null;
  published_on: string | null;
}

export interface WorkAuthorRow { work_id: string; researcher_id: string; author_order: number | null }

export interface InterestRow { subject_type: SubjectKind; subject_id: string; interest_count: number }
export type PublishedComment = Omit<CommentRow, "is_mine"> & { subject_type: SubjectKind; subject_id: string };
export type PublishedResponse = Omit<RebuttalRow, "is_mine"> & { work_id: string; created_at?: string };

const find = (contributors: Contributor[], kind: ContributorKind, id: string) =>
  contributors.find((c) => c.kind === kind && c.id === id);

/** Primary affiliations first; the rest keep the order of the published file. */
const primaryFirst = <T extends { is_primary: boolean }>(rows: T[]) =>
  [...rows].sort((a, b) => Number(b.is_primary) - Number(a.is_primary));

/** Lower author position first, an unknown position last. */
const byPosition = (a: number | null, b: number | null) =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a - b;

/** A researcher's affiliations, each with its institution. Mirrors fetchAffiliationsForResearcher(). */
export function affiliationsOf(researcherId: string, affiliations: AffiliationRow[], contributors: Contributor[]) {
  return primaryFirst(affiliations.filter((a) => a.researcher_id === researcherId)).map((a) => {
    const e = find(contributors, "organization", a.entity_id);
    return {
      id: a.id, role: a.role, started_on: a.started_on, ended_on: a.ended_on, is_primary: a.is_primary,
      entities: e ? { id: e.id, slug: e.slug, name: e.name, city: e.city, country: e.country, description: e.description } : null,
    };
  });
}

/** The people affiliated with an institution. Mirrors fetchPeopleAtEntity(). */
export function peopleAt(entityId: string, affiliations: AffiliationRow[], contributors: Contributor[]) {
  return primaryFirst(affiliations.filter((a) => a.entity_id === entityId)).map((a) => {
    const r = find(contributors, "researcher", a.researcher_id);
    return {
      id: a.id, role: a.role, is_primary: a.is_primary,
      researchers: r ? { id: r.id, slug: r.slug, name: r.name, role: r.role, research_focus: r.research_focus } : null,
    };
  });
}

/** An entry's categories, topics and activities with their labels. Mirrors fetchTaxonomyFor(). */
export function taxonomyOf(c: Contributor, facets: Pick<Facets, "categories" | "activities">) {
  const listed = (group: Facets["categories"], ids: string[] | null) =>
    (ids ?? []).flatMap((id) => group.filter((f) => f.slug === id));
  return {
    categories: listed(facets.categories, c.category_ids).map((f) => ({ id: f.slug, label: f.label })),
    topics: (c.topic_slugs ?? []).map((slug, i) => ({ slug, label: c.topic_labels?.[i] ?? slug })),
    activities: listed(facets.activities, c.activity_ids).map((f) => ({
      id: f.slug, label: f.label, color: f.color, isPrimary: f.slug === c.primary_activity,
    })),
  };
}

const alphabetical = new Intl.Collator("en").compare;

/**
 * The papers listed on the profiles of an institution's people, by author then
 * title. Mirrors public.entity_publications().
 */
export function entityPublicationRows(entityId: string, affiliations: AffiliationRow[], contributors: Contributor[]) {
  return affiliations
    .filter((a) => a.entity_id === entityId)
    .flatMap((a) => {
      const r = find(contributors, "researcher", a.researcher_id);
      return (r?.notable_papers ?? [])
        .filter((p) => p?.title != null)
        .map((p) => ({ title: p.title, url: p.url ?? null, author_name: r!.name, author_slug: r!.slug }));
    })
    .sort((a, b) => alphabetical(a.author_name, b.author_name) || alphabetical(a.title, b.title));
}

/** How many people marked each of these as of interest. One nobody marked is absent. Mirrors fetchInterestCounts(). */
export function interestCountsOf(kind: SubjectKind, ids: string[], interest: InterestRow[]): Record<string, number> {
  const wanted = new Set(ids);
  return Object.fromEntries(
    interest.filter((r) => r.subject_type === kind && wanted.has(r.subject_id)).map((r) => [r.subject_id, r.interest_count]),
  );
}

/** The comments a visitor sees on one profile or paper, in the file's order (newest first). Mirrors public.list_comments(). */
export function commentsOf(kind: SubjectKind, id: string, comments: PublishedComment[]): CommentRow[] {
  return comments
    .filter((c) => c.subject_type === kind && c.subject_id === id)
    .map(({ subject_type, subject_id, ...c }) => ({ ...c, is_mine: false }));
}

/** The verified responses to one paper, in the file's order (newest first). Mirrors public.work_rebuttals(). */
export function responsesOf(workId: string, responses: PublishedResponse[]): RebuttalRow[] {
  return responses.filter((r) => r.work_id === workId).map(({ work_id, created_at, ...r }) => ({ ...r, is_mine: false }));
}

const row = (w: PublishedWork, responses: PublishedResponse[]): WorkRow => ({
  work_id: w.id, title: w.title, url: w.url, review_status: w.review_status,
  rebuttal_count: responses.filter((r) => r.work_id === w.id).length,
  abstract: w.abstract, venue: w.venue, published_on: w.published_on,
});

/**
 * A researcher's papers, by their position among the authors and then by
 * title. Mirrors public.researcher_works(). `works` must be in title order,
 * which is how the file is published.
 */
export function researcherWorks(
  researcherId: string, works: PublishedWork[], authors: WorkAuthorRow[], responses: PublishedResponse[],
): WorkRow[] {
  const position = new Map(authors.filter((a) => a.researcher_id === researcherId).map((a) => [a.work_id, a.author_order]));
  return works
    .filter((w) => position.has(w.id))
    .sort((a, b) => byPosition(position.get(a.id)!, position.get(b.id)!))
    .map((w) => row(w, responses));
}

/**
 * The papers of everyone affiliated with an institution, once each, credited
 * to whichever of its people comes first among the authors. Mirrors
 * public.entity_works(), including its order (by paper id). The database leaves
 * a tie between two of its people open; here the name decides.
 */
export function entityWorks(
  entityId: string, works: PublishedWork[], authors: WorkAuthorRow[],
  affiliations: AffiliationRow[], contributors: Contributor[], responses: PublishedResponse[],
): WorkRow[] {
  const people = new Map(affiliations.filter((a) => a.entity_id === entityId).flatMap((a) => {
    const r = find(contributors, "researcher", a.researcher_id);
    return r ? [[r.id, r] as const] : [];
  }));
  const credited = new Map<string, { author: Contributor; position: number | null }>();
  for (const a of authors) {
    const author = people.get(a.researcher_id);
    if (!author) continue;
    const best = credited.get(a.work_id);
    const earlier = !best || (byPosition(a.author_order, best.position) || alphabetical(author.name, best.author.name)) < 0;
    if (earlier) credited.set(a.work_id, { author, position: a.author_order });
  }
  return works
    .filter((w) => credited.has(w.id))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((w) => {
      const { author } = credited.get(w.id)!;
      return { ...row(w, responses), author_name: author.name, author_slug: author.slug };
    });
}
