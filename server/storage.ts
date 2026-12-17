import { type User, type InsertUser, type Entity, type InsertEntity } from "../shared/schema";

/**
 * What a PATCH may carry. Nullable columns can be set back to null, which
 * Partial<> alone cannot express.
 */
type EntityUpdate = { [K in keyof InsertEntity]?: InsertEntity[K] | null };
import { randomUUID } from "crypto";
import { supabase } from "./supabase";

export interface IStorage {
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  
  getEntity(id: string): Promise<Entity | undefined>;
  getEntities(filters?: {
    search?: string;
    category?: string;
    country?: string;
    riskLevel?: string;
    type?: string;
  }): Promise<Entity[]>;
  createEntity(entity: InsertEntity): Promise<Entity>;
  updateEntity(id: string, entity: EntityUpdate): Promise<Entity | undefined>;
  deleteEntity(id: string): Promise<boolean>;
}

export class MemStorage implements IStorage {
  private users: Map<string, User>;

  constructor() {
    this.users = new Map();
  }

  async getUser(id: string): Promise<User | undefined> {
    return this.users.get(id);
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    return Array.from(this.users.values()).find(
      (user) => user.username === username,
    );
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const id = randomUUID();
    const user: User = { ...insertUser, id };
    this.users.set(id, user);
    return user;
  }

  async getEntity(id: string): Promise<Entity | undefined> {
    try {
      const client = supabase;
      if (!client) {
        console.error('[Storage] Supabase client is null when fetching entity');
        return undefined;
      }

      const { data, error } = await (client
        .from('entities') as any)
        .select('*')
        .eq('id', id)
        .single();

      if (error) {
        console.error('[Storage] Error fetching entity:', error);
        return undefined;
      }

      if (!data) return undefined;

      return this.mapSupabaseRowToEntity(data);
    } catch (error: any) {
      console.error('[Storage] Exception in getEntity:', error);
      return undefined;
    }
  }

  async getEntities(filters?: {
    search?: string;
    category?: string;
    country?: string;
    riskLevel?: string;
    type?: string;
  }): Promise<Entity[]> {
    try {
      console.log('[Storage] 🔍 Starting Supabase query...');
      const client = supabase;
      if (!client) {
        console.error('[Storage] ❌ Supabase client is null or undefined');
        return [];
      }

      console.log('[Storage] ✅ Supabase client obtained, querying "entities" table...');
      let query: any = (client.from('entities') as any).select('*');

      if (filters?.category) {
        query = query.eq('category', filters.category);
      }

      if (filters?.country) {
        query = query.ilike('country', `%${filters.country}%`);
      }

      if (filters?.riskLevel) {
        query = query.eq('risk_level', filters.riskLevel);
      }

      if (filters?.type) {
        query = query.eq('type', filters.type);
      }

      const { data, error } = await query;

      if (error) {
        console.error('[Storage] ❌ Supabase query error:', error);
        console.error('[Storage] Error code:', error.code);
        console.error('[Storage] Error message:', error.message);
        console.error('[Storage] Error details:', JSON.stringify(error, null, 2));
        if (error.code === '42P01') {
          console.error('[Storage] 💡 Table "entities" does not exist in Supabase!');
          console.error('[Storage] 💡 Run CREATE TABLE SQL in Supabase SQL Editor');
        }
        return [];
      }

      if (!data) {
        console.log('[Storage] ⚠️ No data returned from Supabase (null response)');
        return [];
      }

      console.log(`[Storage] ✅ SUCCESS: Fetched ${data.length} entities from Supabase database!`);
      console.log(`[Storage] 📊 Database query successful`);
      if (data.length > 0) {
        console.log(`[Storage] 🔍 Sample entity from database:`, {
          id: data[0].id,
          name: data[0].name,
          category: data[0].category,
          country: data[0].country
        });
      }

      let entities: Entity[] = data.map((row: any) => this.mapSupabaseRowToEntity(row));
      console.log(`[Storage] ✅ Mapped ${entities.length} entities from database rows`);

      // Apply search filter (client-side since Supabase text search requires setup)
      if (filters?.search) {
        const searchTerm = filters.search.toLowerCase();
        const beforeCount = entities.length;
        entities = entities.filter(
          (entity) =>
            entity.name.toLowerCase().includes(searchTerm) ||
            entity.description.toLowerCase().includes(searchTerm) ||
            entity.headquarters?.toLowerCase().includes(searchTerm)
        );
        console.log(`[Storage] 🔍 Search filter "${filters.search}": ${beforeCount} → ${entities.length} entities`);
      }

      console.log(`[Storage] ✅ Returning ${entities.length} entities from Supabase database`);
      return entities;
    } catch (error: any) {
      console.error('[Storage] ❌ Exception in getEntities:', error);
      console.error('[Storage] Error name:', error?.name);
      console.error('[Storage] Error message:', error?.message);
      console.error('[Storage] Error stack:', error?.stack);
      return [];
    }
  }

  async createEntity(entity: InsertEntity): Promise<Entity> {
    const newEntity: any = {
      id: randomUUID(),
      name: entity.name,
      category: entity.category,
      country: entity.country,
      latitude: entity.latitude,
      longitude: entity.longitude,
      description: entity.description,
      logo: entity.logo || null,
      tags: entity.tags || [],
      source_links: entity.sourceLinks || [],
      type: entity.type,
      headquarters: entity.headquarters,
      founded: entity.founded || null,
      employees: entity.employees || null,
      risk_level: entity.riskLevel,
    };

    const { data, error } = await (supabase
      .from('entities') as any)
      .insert(newEntity)
      .select()
      .single();

    if (error) {
      console.error('Error creating entity:', error);
      throw new Error(`Failed to create entity: ${error.message}`);
    }

    if (!data) {
      throw new Error('Failed to create entity: No data returned');
    }

    return this.mapSupabaseRowToEntity(data);
  }

  async updateEntity(id: string, entity: EntityUpdate): Promise<Entity | undefined> {
    const updateData: Record<string, any> = {};

    if (entity.name !== undefined) updateData.name = entity.name;
    if (entity.category !== undefined) updateData.category = entity.category;
    if (entity.country !== undefined) updateData.country = entity.country;
    if (entity.latitude !== undefined) updateData.latitude = entity.latitude;
    if (entity.longitude !== undefined) updateData.longitude = entity.longitude;
    if (entity.description !== undefined) updateData.description = entity.description;
    if (entity.logo !== undefined) updateData.logo = entity.logo;
    if (entity.tags !== undefined) updateData.tags = entity.tags;
    if (entity.sourceLinks !== undefined) updateData.source_links = entity.sourceLinks;
    if (entity.type !== undefined) updateData.type = entity.type;
    if (entity.headquarters !== undefined) updateData.headquarters = entity.headquarters;
    if (entity.founded !== undefined) updateData.founded = entity.founded;
    if (entity.employees !== undefined) updateData.employees = entity.employees;
    if (entity.riskLevel !== undefined) updateData.risk_level = entity.riskLevel;

    const { data, error } = await (supabase
      .from('entities') as any)
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('Error updating entity:', error);
      return undefined;
    }

    if (!data) return undefined;

    return this.mapSupabaseRowToEntity(data);
  }

  async deleteEntity(id: string): Promise<boolean> {
    const { error } = await (supabase
      .from('entities') as any)
      .delete()
      .eq('id', id);

    if (error) {
      console.error('Error deleting entity:', error);
      return false;
    }

    return true;
  }

  private mapSupabaseRowToEntity(row: any): Entity {
    return {
      id: row.id,
      name: row.name,
      category: row.category,
      country: row.country,
      latitude: row.latitude,
      longitude: row.longitude,
      description: row.description,
      logo: row.logo,
      tags: Array.isArray(row.tags) ? row.tags : (typeof row.tags === 'string' ? JSON.parse(row.tags || '[]') : []),
      sourceLinks: Array.isArray(row.source_links) ? row.source_links : (typeof row.source_links === 'string' ? JSON.parse(row.source_links || '[]') : []),
      type: row.type,
      headquarters: row.headquarters,
      founded: row.founded,
      employees: row.employees,
      riskLevel: row.risk_level,
    };
  }
}

export const storage = new MemStorage();
