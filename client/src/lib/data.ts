import { supabase } from '@/lib/supabase';
import { publishedRecords } from "./published";
import { normalizePapers, type Paper } from '@/lib/papers';

export interface Entity {
  id: string;
  /** URL slug. Always set by the mappers below; optional so the parallel
   *  type in shared/entity.types.ts stays assignable to this one. */
  slug?: string;
  name: string;
  category: string;
  type: string;
  country: string;
  headquarters: string | null;
  latitude: number;
  longitude: number;
  description: string;
  tags: string[];
  sourceLinks: string[];
  founded: string | null;
  employees: string | null;
  riskLevel: string | null;
  logo: string | null;
}

export interface Researcher {
  id: string;
  slug?: string;
  name: string;
  currentAffiliation: string | null;
  role: string | null;
  researchFocus: string | null;
  notablePapers: Paper[];
  sourceLinks: string[];
  country: string | null;
  city?: string | null;
  entityId: string | null;
}

export type DisplayItem = Entity | (Researcher & { type: 'Researcher' });

/** Fetch entities from Supabase, falling back to static JSON. */
export async function fetchEntities(): Promise<Entity[]> {
  const published = await publishedRecords();
  if (published) return published.entities.map(mapEntity);

  try {
    console.log('[Data] Fetching entities from Supabase...');

    const { data, error } = await supabase
      .from('entities')
      .select('*')
      .order('name');

    if (!error && data && data.length > 0) {
      console.log(`[Data] ✅ Loaded ${data.length} entities from Supabase`);
      // Map snake_case to camelCase
      return data.map((e: any) => ({
        id: String(e.id),
        slug: e.slug ?? String(e.id),
        name: e.name,
        category: e.category,
        type: e.type,
        country: e.country,
        headquarters: e.headquarters,
        latitude: e.latitude,
        longitude: e.longitude,
        description: e.description,
        tags: e.tags || [],
        sourceLinks: e.source_links || e.sourceLinks || [],
        founded: e.founded,
        employees: e.employees,
        riskLevel: e.risk_level || e.riskLevel,
        logo: e.logo,
      }));
    }

    console.log('[Data] Falling back to static JSON...');
    const response = await fetch('/data/entities.json');
    if (!response.ok) {
      return [];
    }

    const jsonData = await response.json();
    const entities = jsonData.entities || [];

    return entities.map((e: any) => ({
      id: String(e.id),
      slug: e.slug ?? String(e.id),
      name: e.name,
      category: e.category,
      type: e.type,
      country: e.country,
      headquarters: e.headquarters,
      latitude: e.latitude,
      longitude: e.longitude,
      description: e.description,
      tags: e.tags || [],
      sourceLinks: e.sourceLinks || e.source_links || [],
      founded: e.founded,
      employees: e.employees,
      riskLevel: e.riskLevel || e.risk_level,
      logo: e.logo,
    }));
  } catch (error) {
    console.error('[Data] Error fetching entities:', error);
    return [];
  }
}

/** Approximate centre of each country. */
const COUNTRY_COORDINATES: Record<string, { lat: number; lng: number }> = {
  'United States': { lat: 39.8283, lng: -98.5795 },
  'Sweden': { lat: 60.1282, lng: 18.6435 },
  'Germany': { lat: 51.1657, lng: 10.4515 },
  'Switzerland': { lat: 46.8182, lng: 8.2275 },
  'United Kingdom': { lat: 55.3781, lng: -3.4360 },
  'Canada': { lat: 56.1304, lng: -106.3468 },
  'Brazil': { lat: -14.2350, lng: -51.9253 },
  'Nigeria': { lat: 9.0820, lng: 8.6753 },
  'India': { lat: 20.5937, lng: 78.9629 },
  'China': { lat: 35.8617, lng: 104.1954 },
  'Japan': { lat: 36.2048, lng: 138.2529 },
  'Australia': { lat: -25.2744, lng: 133.7751 },
  'France': { lat: 46.2276, lng: 2.2137 },
  'Italy': { lat: 41.8719, lng: 12.5674 },
  'Spain': { lat: 40.4637, lng: -3.7492 },
  'Netherlands': { lat: 52.1326, lng: 5.2913 },
  'Belgium': { lat: 50.5039, lng: 4.4699 },
  'Austria': { lat: 47.5162, lng: 14.5501 },
  'Poland': { lat: 51.9194, lng: 19.1451 },
  'Russia': { lat: 61.5240, lng: 105.3188 },
  'South Korea': { lat: 35.9078, lng: 127.7669 },
  'Singapore': { lat: 1.3521, lng: 103.8198 },
  'Israel': { lat: 31.0461, lng: 34.8516 },
  'South Africa': { lat: -30.5595, lng: 22.9375 },
  'Mexico': { lat: 23.6345, lng: -102.5528 },
  'Argentina': { lat: -38.4161, lng: -63.6167 },
  'Chile': { lat: -35.6751, lng: -71.5430 },
  'Colombia': { lat: 4.5709, lng: -74.2973 },
  'Peru': { lat: -9.1900, lng: -75.0152 },
  'Egypt': { lat: 26.0975, lng: 31.2357 },
  'Kenya': { lat: -0.0236, lng: 37.9062 },
  'Ghana': { lat: 7.9465, lng: -1.0232 },
  'Turkey': { lat: 38.9637, lng: 35.2433 },
  'Saudi Arabia': { lat: 23.8859, lng: 45.0792 },
  'United Arab Emirates': { lat: 23.4241, lng: 53.8478 },
  'Thailand': { lat: 15.8700, lng: 100.9925 },
  'Indonesia': { lat: -0.7893, lng: 113.9213 },
  'Malaysia': { lat: 4.2105, lng: 101.9758 },
  'Philippines': { lat: 12.8797, lng: 121.7740 },
  'Vietnam': { lat: 14.0583, lng: 108.2772 },
  'New Zealand': { lat: -40.9006, lng: 174.8860 },
};

/** Coordinates for a researcher: the linked entity's, then the country's, then null. */
export function getResearcherCoordinates(
  researcher: Researcher,
  entities: Entity[]
): { lat: number; lng: number } | null {
  if (researcher.entityId) {
    const linkedEntity = entities.find(e => e.id === researcher.entityId);
    if (linkedEntity && 
        typeof linkedEntity.latitude === 'number' && 
        typeof linkedEntity.longitude === 'number' &&
        !isNaN(linkedEntity.latitude) && 
        !isNaN(linkedEntity.longitude)) {
      return {
        lat: linkedEntity.latitude,
        lng: linkedEntity.longitude
      };
    }
  }
  
  if (researcher.country && COUNTRY_COORDINATES[researcher.country]) {
    return COUNTRY_COORDINATES[researcher.country];
  }
  
  return null;
}

export async function fetchResearchers(): Promise<Researcher[]> {
  const published = await publishedRecords();
  if (published) return published.researchers.map(mapResearcher);

  try {
    console.log('[Data] 🔍 Fetching researchers from Supabase...');

    const { data, error } = await supabase
      .from('researchers')
      .select('*')
      .order('name');

    console.log('[Data] 📊 Researchers query result:', { 
      hasData: !!data, 
      dataLength: data?.length || 0,
      dataIsArray: Array.isArray(data),
      dataType: typeof data,
      error: error,
      errorCode: error?.code,
      errorMessage: error?.message
    });

    if (error) {
      console.error('[Data] ❌ Error fetching researchers:', error);
      console.error('[Data] Error code:', error.code);
      console.error('[Data] Error message:', error.message);
      console.error('[Data] Error details:', error.details);
      console.error('[Data] Error hint:', error.hint);
      
      if (error.code === '42P01') {
        console.error('[Data] 💡 Table "researchers" does not exist. Create it in Supabase SQL Editor.');
      } else if (error.code === '42501') {
        console.error('[Data] 💡 Permission denied. RLS may be enabled. Run: ALTER TABLE researchers DISABLE ROW LEVEL SECURITY;');
      }
      
      return [];
    }

    if (!data || data.length === 0) {
      console.warn('[Data] ⚠️ No researchers found in database');
      console.warn('[Data] 💡 This could mean:');
      console.warn('[Data]    1. The table is empty - check in Supabase SQL Editor: SELECT COUNT(*) FROM researchers;');
      console.warn('[Data]    2. RLS is still enabled - run: ALTER TABLE researchers DISABLE ROW LEVEL SECURITY;');
      console.warn('[Data]    3. Check the table name matches exactly: "researchers" (lowercase)');
      return [];
    }

    console.log(`[Data] ✅ Loaded ${data.length} researchers from Supabase`);
    
    // Log first researcher to debug mapping
    if (data.length > 0) {
      console.log('[Data] 📋 Sample researcher (raw):', data[0]);
    }

    // Map snake_case to camelCase
    const mapped = (data || []).map((r: any) => {
      const researcher: Researcher = {
        id: String(r.id),
        slug: r.slug ?? String(r.id),
        name: r.name || '',
        currentAffiliation: r.current_affiliation || r.currentAffiliation || null,
        role: r.role || null,
        researchFocus: r.research_focus || r.researchFocus || null,
        notablePapers: normalizePapers(
          Array.isArray(r.notable_papers) ? r.notable_papers
          : Array.isArray(r.notablePapers) ? r.notablePapers
          : typeof r.notable_papers === 'string' ? JSON.parse(r.notable_papers || '[]')
          : [],
        ),
        sourceLinks: Array.isArray(r.source_links) ? r.source_links : 
                     Array.isArray(r.sourceLinks) ? r.sourceLinks : 
                     (typeof r.source_links === 'string' ? JSON.parse(r.source_links || '[]') : []) || [],
        country: r.country || null,
        city: r.city || null,
        entityId: r.entity_id || r.entityId || null,
      };
      return researcher;
    });

    if (mapped.length > 0) {
      console.log('[Data] 📋 Sample researcher (mapped):', mapped[0]);
    }

    return mapped;
  } catch (error: any) {
    console.error('[Data] ❌ Exception fetching researchers:', error);
    console.error('[Data] Exception message:', error?.message);
    console.error('[Data] Exception stack:', error?.stack);
    return [];
  }
}


// Slug lookups for detail pages: one indexed lookup, not a fetch of every row.

function mapEntity(e: any): Entity {
  return {
    id: String(e.id),
    slug: e.slug ?? String(e.id),
    name: e.name,
    category: e.category,
    type: e.type,
    country: e.country,
    headquarters: e.headquarters,
    latitude: e.latitude,
    longitude: e.longitude,
    description: e.description,
    tags: e.tags || [],
    sourceLinks: e.source_links || [],
    founded: e.founded,
    employees: e.employees,
    riskLevel: e.risk_level,
    logo: e.logo,
  };
}

function mapResearcher(r: any): Researcher {
  return {
    id: String(r.id),
    slug: r.slug ?? String(r.id),
    name: r.name || '',
    currentAffiliation: r.current_affiliation ?? null,
    role: r.role ?? null,
    researchFocus: r.research_focus ?? null,
    notablePapers: normalizePapers(r.notable_papers),
    sourceLinks: Array.isArray(r.source_links) ? r.source_links : [],
    country: r.country ?? null,
    city: r.city ?? null,
    entityId: r.entity_id ?? null,
  };
}

export async function fetchEntityBySlug(slug: string): Promise<Entity | null> {
  // shortcut: an entry missing from the files is looked up in the database, since it may be newer than the last publish; drop that with visitor database access.
  const published = await publishedRecords();
  const found = published?.entities.find((e) => e.slug === slug) ?? published?.entities.find((e) => String(e.id) === slug);
  if (found) return mapEntity(found);

  const { data, error } = await supabase
    .from('entities').select('*').eq('slug', slug).maybeSingle();
  if (error) throw error;
  if (data) return mapEntity(data);

  // Fallback: resolve a raw id. Old-style ids are not advertised, but internal
  // references (a published submission record, say) still hold them.
  const byId = await supabase.from('entities').select('*').eq('id', slug).maybeSingle();
  if (byId.error) throw byId.error;
  return byId.data ? mapEntity(byId.data) : null;
}

export async function fetchResearcherBySlug(slug: string): Promise<Researcher | null> {
  const published = await publishedRecords();
  const found = published?.researchers.find((r) => r.slug === slug) ?? published?.researchers.find((r) => String(r.id) === slug);
  if (found) return mapResearcher(found);

  const { data, error } = await supabase
    .from('researchers').select('*').eq('slug', slug).maybeSingle();
  if (error) throw error;
  if (data) return mapResearcher(data);

  const byId = await supabase.from('researchers').select('*').eq('id', slug).maybeSingle();
  if (byId.error) return null;   // invalid uuid text casts throw; treat as not found
  return byId.data ? mapResearcher(byId.data) : null;
}

/** Researchers affiliated with a given entity — the reverse of the link. */
export async function fetchResearchersForEntity(entityId: string): Promise<Researcher[]> {
  const published = await publishedRecords();
  if (published) return published.researchers.filter((r) => r.entity_id === entityId).map(mapResearcher);

  const { data, error } = await supabase
    .from('researchers').select('*').eq('entity_id', entityId).order('name');
  if (error) throw error;
  return (data ?? []).map(mapResearcher);
}

/** The institution a researcher belongs to, if the link resolves. */
export async function fetchEntityById(entityId: string): Promise<Entity | null> {
  const published = await publishedRecords();
  const found = published?.entities.find((e) => String(e.id) === entityId);
  if (found) return mapEntity(found);

  const { data, error } = await supabase
    .from('entities').select('*').eq('id', entityId).maybeSingle();
  if (error) throw error;
  return data ? mapEntity(data) : null;
}
