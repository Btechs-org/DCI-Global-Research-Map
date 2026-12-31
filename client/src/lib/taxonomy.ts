/**
 * Data layer for the relational taxonomy. Filtering happens in Postgres via
 * search_contributors(), not in the browser.
 */
import { supabase } from '@/lib/supabase';
import { normalizePapers, type Paper } from '@/lib/papers';

export type ContributorKind = 'organization' | 'researcher';

export interface Contributor {
  id: string;
  kind: ContributorKind;
  slug: string;
  name: string;
  description: string | null;
  latitude: number | null;
  longitude: number | null;
  city: string | null;
  country: string | null;
  state_region: string | null;
  headquarters: string | null;
  contributor_type_id: string | null;
  place_id: string | null;
  contributor_type_label: string | null;
  founded: number | null;
  employees: string | null;
  logo: string | null;
  source_links: string[] | null;
  role: string | null;
  research_focus: string | null;
  notable_papers: Paper[] | null;
  primary_activity: string | null;
  activity_ids: string[];
  category_ids: string[];
  topic_slugs: string[];
  topic_labels: string[];
  country_name: string | null;
  continent_name: string | null;
  region_names: string[];
  needs_review: boolean;
  /** Legacy columns, retained until Phase E drops them. */
  legacy_type: string | null;
  legacy_category: string | null;
  legacy_risk_level: string | null;
  tags: string[] | null;
}

export interface Facet { slug: string; label: string; count: number; kind?: string; color?: string }
export interface Facets {
  places: Facet[];
  types: Facet[];
  categories: Facet[];
  activities: Facet[];
  topics: Facet[];
}

export interface ContributorFilters {
  search?: string;
  kind?: ContributorKind | null;
  /** A continent, region or country slug — resolved server-side. */
  place?: string | null;
  type?: string | null;
  categories?: string[];
  activities?: string[];
  topics?: string[];
}

const nullIfEmpty = <T,>(v: T[] | undefined) => (v && v.length ? v : null);

export async function searchContributors(f: ContributorFilters = {}): Promise<Contributor[]> {
  const { data, error } = await supabase.rpc('search_contributors', {
    p_search: f.search?.trim() || null,
    p_kind: f.kind ?? null,
    p_place: f.place ?? null,
    p_type: f.type ?? null,
    p_categories: nullIfEmpty(f.categories),
    p_activities: nullIfEmpty(f.activities),
    p_topics: nullIfEmpty(f.topics),
  });
  if (error) throw error;
  return (data ?? []) as Contributor[];
}

/** Counts per filter value, so dropdowns can show totals and hide empties. */
export async function fetchFacets(): Promise<Facets> {
  const { data, error } = await supabase.rpc('contributor_facets');
  if (error) throw error;
  const f = (data ?? {}) as Partial<Facets>;
  return {
    places: f.places ?? [], types: f.types ?? [], categories: f.categories ?? [],
    activities: f.activities ?? [], topics: f.topics ?? [],
  };
}

/** Debounced topic autocomplete for the submission form. */
export async function searchTopics(q: string, limit = 10) {
  const { data, error } = await supabase.rpc('search_topics', { p_q: q, p_limit: limit });
  if (error) throw error;
  return (data ?? []) as { slug: string; label: string; source: string; usage_count: number }[];
}

/** Places grouped for a single geography dropdown: continents, then regions, then countries. */
export function groupPlaces(places: Facet[]) {
  const order = { continent: 0, region: 1, country: 2 } as Record<string, number>;
  const groups: Record<string, Facet[]> = { continent: [], region: [], country: [] };
  for (const p of places) if (p.kind && groups[p.kind]) groups[p.kind].push(p);
  for (const k of Object.keys(groups)) groups[k].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return { groups, order };
}

/** Detail-page helpers — the relationships, read from the join tables. */
export async function fetchAffiliationsForResearcher(researcherId: string) {
  const { data, error } = await supabase
    .from('affiliations')
    .select('id, role, started_on, ended_on, is_primary, entities:entity_id (id, slug, name, city, country, description)')
    .eq('researcher_id', researcherId)
    .order('is_primary', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function fetchPeopleAtEntity(entityId: string) {
  const { data, error } = await supabase
    .from('affiliations')
    .select('id, role, is_primary, researchers:researcher_id (id, slug, name, role, research_focus)')
    .eq('entity_id', entityId)
    .order('is_primary', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function fetchTaxonomyFor(kind: ContributorKind, id: string) {
  const catTable = kind === 'organization' ? 'entity_categories' : 'researcher_categories';
  const topTable = kind === 'organization' ? 'entity_topics' : 'researcher_topics';
  const actTable = kind === 'organization' ? 'entity_activities' : 'researcher_activities';
  const key = kind === 'organization' ? 'entity_id' : 'researcher_id';

  const [cats, tops, acts] = await Promise.all([
    supabase.from(catTable).select('research_categories:category_id (id, label)').eq(key, id),
    supabase.from(topTable).select('topics:topic_id (slug, label)').eq(key, id),
    supabase.from(actTable).select('is_primary, activities:activity_id (id, label, color)').eq(key, id),
  ]);
  return {
    categories: (cats.data ?? []).map((r: any) => r.research_categories).filter(Boolean),
    topics:     (tops.data ?? []).map((r: any) => r.topics).filter(Boolean),
    activities: (acts.data ?? []).map((r: any) => ({ ...r.activities, isPrimary: r.is_primary })).filter(a => a.id),
  };
}

// Submission form lookups. These read the fixed vocabularies directly (anon has
// SELECT on them) and use RPCs for the two autocompletes, so the browser never
// pulls every country or the whole entity table.

export interface Lookup { id: string; label: string; description?: string | null; color?: string | null }

export async function fetchLookups(): Promise<{
  contributorTypes: Lookup[];
  categories: Lookup[];
  activities: Lookup[];
}> {
  const [types, cats, acts] = await Promise.all([
    supabase.from('contributor_types').select('id, label, description').order('sort_order'),
    supabase.from('research_categories').select('id, label, description').order('sort_order'),
    supabase.from('activities').select('id, label, description, color').order('sort_order'),
  ]);
  if (types.error) throw types.error;
  if (cats.error) throw cats.error;
  if (acts.error) throw acts.error;
  return {
    contributorTypes: (types.data ?? []) as Lookup[],
    categories: (cats.data ?? []) as Lookup[],
    activities: (acts.data ?? []) as Lookup[],
  };
}

export interface PlaceMatch { id: string; name: string; slug: string; iso_code: string | null; continent: string | null }

/** Country autocomplete. Continent and region are derived, never asked for. */
export async function searchPlaces(q: string, limit = 10): Promise<PlaceMatch[]> {
  const { data, error } = await supabase.rpc('search_places', { p_q: q, p_limit: limit });
  if (error) throw error;
  return (data ?? []) as PlaceMatch[];
}

export interface OrganizationMatch { id: string; name: string; slug: string; country: string | null }

/** Affiliation autocomplete against organisations already on the map. */
export interface ResearcherMatch {
  id: string;
  name: string;
  current_affiliation: string | null;
  country: string | null;
}

/**
 * Researchers already on the map, for crediting the authors of a paper. An
 * empty query returns the first page alphabetically, so the picker opens on a
 * list. Plain ilike because the table is small; past a few thousand rows this
 * should become an RPC like search_organizations.
 */
export async function searchResearchers(q: string, limit = 20): Promise<ResearcherMatch[]> {
  let query = supabase
    .from('researchers')
    .select('id, name, current_affiliation, country')
    .order('name', { ascending: true })
    .limit(limit);

  const term = q.trim();
  if (term) query = query.ilike('name', `%${term}%`);

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as ResearcherMatch[];
}

export async function searchOrganizations(q: string, limit = 10): Promise<OrganizationMatch[]> {
  if (!q.trim()) return [];
  const { data, error } = await supabase.rpc('search_organizations', { p_q: q, p_limit: limit });
  if (error) throw error;
  return (data ?? []) as OrganizationMatch[];
}

// Admin editing. Reads and writes go through RPCs so a save replaces the record
// and its join rows in one transaction.

export interface EditRecord {
  record: Record<string, any>;
  place: { id: string; name: string } | null;
  category_ids: string[];
  activity_id: string | null;
  topics: { slug: string; label: string }[];
  affiliation?: { id: string; name: string; role: string | null } | null;
}

export async function fetchEditRecord(kind: ContributorKind, id: string): Promise<EditRecord> {
  const { data, error } = await supabase.rpc('contributor_edit_record', { p_kind: kind, p_id: id });
  if (error) throw error;
  return data as EditRecord;
}

/** p_id null creates. Returns the id and slug of the saved record. */
export async function saveEntity(id: string | null, payload: Record<string, any>) {
  const { data, error } = await supabase.rpc('save_entity', { p_id: id, p_payload: payload });
  if (error) throw error;
  return data as { ok: boolean; id: string; slug: string };
}

export async function saveResearcher(id: string | null, payload: Record<string, any>) {
  const { data, error } = await supabase.rpc('save_researcher', { p_id: id, p_payload: payload });
  if (error) throw error;
  return data as { ok: boolean; id: string; slug: string };
}

export interface EntityPublication extends Paper {
  author_name: string;
  author_slug: string;
}

/** The database's rows, or the same rows worked out from the published files, as the page shows them. */
export function toEntityPublications(rows: { title: string; url: string | null; author_name: string; author_slug: string }[]): EntityPublication[] {
  return rows
    .map((r) => {
      const [paper] = normalizePapers([{ title: r.title, url: r.url }]);
      return paper ? { ...paper, author_name: r.author_name, author_slug: r.author_slug } : null;
    })
    .filter(Boolean) as EntityPublication[];
}

/**
 * Publications for an organisation, drawn from its affiliated researchers.
 * Institutions have no papers field of their own.
 */
export async function fetchEntityPublications(entityId: string): Promise<EntityPublication[]> {
  const { data, error } = await supabase.rpc('entity_publications', { p_entity_id: entityId });
  if (error) throw error;
  return toEntityPublications(data ?? []);
}

export interface ContributorCounts { organizations: number; researchers: number; total: number }

/**
 * Live totals for the home page. `head: true` with an exact count makes
 * Postgres return the number in a Content-Range header and no rows.
 */
export async function fetchContributorCounts(): Promise<ContributorCounts> {
  const countOf = async (kind: ContributorKind) => {
    const { count, error } = await supabase
      .from('contributors')
      .select('*', { count: 'exact', head: true })
      .eq('kind', kind);
    if (error) throw error;
    return count ?? 0;
  };
  const [organizations, researchers] = await Promise.all([
    countOf('organization'),
    countOf('researcher'),
  ]);
  return { organizations, researchers, total: organizations + researchers };
}
