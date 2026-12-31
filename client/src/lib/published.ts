/**
 * The public map as visitors get it: from the published files
 * (script/publish-data.ts writes them, GitHub Pages serves them), with no
 * database involved. The admin screens do not use this; they read the database
 * directly, because they need the current state and fields that are not published.
 */
import { filterContributors } from "./directory-filter";
import { fetchEntityWorks, fetchResearcherWorks, type WorkRow } from "./participation";
import {
  affiliationsOf, entityPublicationRows, entityWorks, peopleAt, researcherWorks, taxonomyOf,
  type AffiliationRow, type PublishedWork, type WorkAuthorRow,
} from "./profile-data";
import {
  fetchAffiliationsForResearcher, fetchContributorCounts, fetchEntityPublications, fetchFacets, fetchPeopleAtEntity,
  fetchTaxonomyFor, searchContributors, toEntityPublications,
  type Contributor, type ContributorCounts, type ContributorFilters, type ContributorKind, type EntityPublication, type Facets,
} from "./taxonomy";

const BASE = (import.meta.env.VITE_PUBLISHED_DATA_URL as string | undefined)
  ?? "https://btechs-org.github.io/DCI-Global-Research-Map/data";

interface Published {
  contributors: Contributor[];
  facets: Facets;
  places: Record<string, string[]>;
}

async function get(name: string) {
  // no-cache: ask whether the file changed, so a fresh publish shows at once.
  const response = await fetch(`${BASE}/${name}`, { cache: "no-cache" });
  if (!response.ok) throw new Error(`${name} answered ${response.status}`);
  return response.json();
}

let loading: Promise<Published> | null = null;

/** Fetched once per visit, then every filter and count is worked out in the browser. */
function loadPublished(): Promise<Published> {
  loading ??= (async () => {
    const [contributors, facets, places] = await Promise.all([
      get("contributors.json"), get("facets.json"), get("places.json"),
    ]);
    return { contributors, facets, places };
  })().catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

// shortcut: falls back to the database when the files cannot be loaded; remove the fallback when visitors lose database access.
async function publishedOr<T>(fromFiles: (p: Published) => T, fromDatabase: () => Promise<T>): Promise<T> {
  let published: Published;
  try {
    published = await loadPublished();
  } catch (e) {
    console.warn("[published] files unavailable, reading the database instead:", (e as Error).message);
    return fromDatabase();
  }
  return fromFiles(published);
}

/** One row of entities.json or researchers.json, with the database's column names. */
export type PublishedRecord = Record<string, any> & { id: string; slug: string; name: string };

let loadingRecords: Promise<{ entities: PublishedRecord[]; researchers: PublishedRecord[] }> | null = null;

/**
 * Institutions and researchers for the map and the profile pages, or null when
 * the files cannot be loaded and the caller should read the database.
 */
export async function publishedRecords(): Promise<{ entities: PublishedRecord[]; researchers: PublishedRecord[] } | null> {
  loadingRecords ??= (async () => {
    const [entities, researchers] = await Promise.all([get("entities.json"), get("researchers.json")]);
    return { entities, researchers };
  })();
  try {
    return await loadingRecords;
  } catch (e) {
    loadingRecords = null;
    console.warn("[published] map files unavailable, reading the database instead:", (e as Error).message);
    return null;
  }
}

/** The directory, filtered. Same entries in the same order as the database would give. */
export function publicContributors(f: ContributorFilters = {}): Promise<Contributor[]> {
  return publishedOr((p) => filterContributors(p.contributors, p.places, f), () => searchContributors(f));
}

/** Counts per filter value. */
export function publicFacets(): Promise<Facets> {
  return publishedOr(
    (p) => ({
      places: p.facets.places ?? [], types: p.facets.types ?? [], categories: p.facets.categories ?? [],
      activities: p.facets.activities ?? [], topics: p.facets.topics ?? [],
    }),
    fetchFacets,
  );
}

/** Totals for the home page. */
export function publicCounts(): Promise<ContributorCounts> {
  return publishedOr((p) => {
    const organizations = p.contributors.filter((c) => c.kind === "organization").length;
    const researchers = p.contributors.filter((c) => c.kind === "researcher").length;
    return { organizations, researchers, total: organizations + researchers };
  }, fetchContributorCounts);
}

/** What a profile page adds to the directory's files: affiliations, and the papers visitors may see. */
interface Profiles extends Published {
  affiliations: AffiliationRow[];
  works: PublishedWork[];
  authors: WorkAuthorRow[];
}

let loadingProfiles: Promise<Profiles> | null = null;

/** Fetched on the first profile page of a visit. */
function loadProfiles(): Promise<Profiles> {
  loadingProfiles ??= (async () => {
    const [published, affiliations, works, authors] = await Promise.all([
      loadPublished(), get("affiliations.json"), get("works.json"), get("work_authors.json"),
    ]);
    return { ...published, affiliations, works, authors };
  })().catch((e) => {
    loadingProfiles = null;
    throw e;
  });
  return loadingProfiles;
}

// shortcut: reads the database when the files cannot be loaded, or do not list this profile yet because it is newer than the last publish; remove both when visitors lose database access.
async function profileOr<T>(
  kind: ContributorKind, id: string,
  fromFiles: (p: Profiles, self: Contributor) => T, fromDatabase: () => Promise<T>,
): Promise<T> {
  let profiles: Profiles;
  try {
    profiles = await loadProfiles();
  } catch (e) {
    console.warn("[published] profile files unavailable, reading the database instead:", (e as Error).message);
    return fromDatabase();
  }
  const self = profiles.contributors.find((c) => c.kind === kind && c.id === id);
  return self ? fromFiles(profiles, self) : fromDatabase();
}

/** A researcher's affiliations, each with its institution, primary first. */
export function publicAffiliationsOf(researcherId: string): Promise<any[]> {
  return profileOr<any[]>("researcher", researcherId,
    (p) => affiliationsOf(researcherId, p.affiliations, p.contributors),
    () => fetchAffiliationsForResearcher(researcherId));
}

/** The people affiliated with an institution. */
export function publicPeopleAt(entityId: string): Promise<any[]> {
  return profileOr<any[]>("organization", entityId,
    (p) => peopleAt(entityId, p.affiliations, p.contributors),
    () => fetchPeopleAtEntity(entityId));
}

/** An entry's categories, topics and activities. */
export function publicTaxonomyFor(kind: ContributorKind, id: string): Promise<{ categories: any[]; topics: any[]; activities: any[] }> {
  return profileOr(kind, id, (p, self) => taxonomyOf(self, p.facets), () => fetchTaxonomyFor(kind, id));
}

/** The papers listed on the profiles of an institution's people. */
export function publicEntityPublications(entityId: string): Promise<EntityPublication[]> {
  return profileOr("organization", entityId,
    (p) => toEntityPublications(entityPublicationRows(entityId, p.affiliations, p.contributors)),
    () => fetchEntityPublications(entityId));
}

/** A researcher's papers. */
export function publicResearcherWorks(researcherId: string): Promise<WorkRow[]> {
  return profileOr("researcher", researcherId,
    (p) => researcherWorks(researcherId, p.works, p.authors),
    () => fetchResearcherWorks(researcherId));
}

/** The papers of everyone affiliated with an institution. */
export function publicEntityWorks(entityId: string): Promise<WorkRow[]> {
  return profileOr("organization", entityId,
    (p) => entityWorks(entityId, p.works, p.authors, p.affiliations, p.contributors),
    () => fetchEntityWorks(entityId));
}
