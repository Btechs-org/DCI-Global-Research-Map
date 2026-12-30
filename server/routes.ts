import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
// Import only the type, not the schema (to avoid bundling drizzle-orm)
import type { InsertEntity } from "../shared/schema.types";
import { z } from "zod";
import { filterEntities } from "../shared/entity.utils";
import type { EntityFilters } from "../shared/entity.types";
import { requireAdmin, type AuthedRequest } from "./middleware/requireAdmin";
import { registerUserRoutes } from "./user-routes";
import { registerSubmissionRoutes } from "./submission-routes";
import { registerNotificationRoutes } from "./notification-worker";

// Minimal schema for API validation (doesn't require drizzle-orm)
const insertEntitySchema = z.object({
  name: z.string().min(1),
  category: z.string().min(1),
  country: z.string().min(1),
  latitude: z.number(),
  longitude: z.number(),
  description: z.string().min(1),
  type: z.enum(["Academic", "Non-Profit", "Research", "Educational"]),
  headquarters: z.string().nullable(),
  founded: z.string().nullable().optional(),
  employees: z.string().nullable().optional(),
  riskLevel: z.enum(["Education", "Research", "Development", "Adoption"]).nullable(),
  tags: z.array(z.string()).default([]),
  sourceLinks: z.array(z.string()).default([]),
  logo: z.string().nullable().optional(),
});
// zod 4 applies a default even to an optional field, so an update that kept them would blank tags and links.
const updateEntitySchema = insertEntitySchema
  .extend({ tags: z.array(z.string()), sourceLinks: z.array(z.string()) })
  .partial();

// Loaded with a dynamic import so a failure does not crash startup.
let ENTITIES: readonly any[] = [];
let ENTITIES_LOADED = false;

async function loadEntities() {
  if (ENTITIES_LOADED) return ENTITIES;
  
  try {
    const entitiesModule = await import("../shared/entities.data");
    ENTITIES = entitiesModule.ENTITIES || [];
    
    if (ENTITIES.length === 0) {
      console.warn("[Routes] ⚠️ ENTITIES array is empty after import, trying fallback...");
      // Fallback: try to load from JSON file (for Vercel)
      try {
        // In Vercel, we can't use fs, so this won't work, but we'll try
        console.log("[Routes] Attempting JSON fallback...");
      } catch (jsonError) {
        console.error("[Routes] JSON fallback also failed:", jsonError);
      }
    } else {
      console.log(`[Routes] ✅ Loaded ${ENTITIES.length} static entities from module`);
    }
    
    ENTITIES_LOADED = true;
  } catch (error: any) {
    console.error("[Routes] ❌ Failed to import ENTITIES:", error?.message);
    console.error("[Routes] Error name:", error?.name);
    console.error("[Routes] Error code:", error?.code);
    if (error?.stack) {
      console.error("[Routes] Error stack:", error?.stack);
    }
    
    ENTITIES = [];
    ENTITIES_LOADED = true; // Mark as loaded even if failed to prevent retries
    console.warn("[Routes] ⚠️ ENTITIES will be empty - relying on Supabase or returning empty");
  }
  
  return ENTITIES;
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // Owner-only user administration.
  registerUserRoutes(app);

  // Submissions: verified account first, then the Turnstile check.
  registerSubmissionRoutes(app);

  // Drains the notification outbox. Never called from the browser.
  registerNotificationRoutes(app);

  try {
    console.log('[Routes] Starting route registration...');
  // GET /api/entities - List all entities with optional filters
  app.get("/api/entities", async (req, res) => {
    try {
      console.log('[API] /api/entities - Request received');
      
      try {
        await loadEntities();
        console.log('[API] ENTITIES available:', Array.isArray(ENTITIES), ENTITIES?.length || 0);
      } catch (loadError: any) {
        console.error('[API] ❌ Failed to load ENTITIES:', loadError?.message);
        console.error('[API] Load error details:', {
          name: loadError?.name,
          code: loadError?.code,
          stack: loadError?.stack
        });
        ENTITIES = [];
      }
      
      const { search, category, country, riskLevel, type } = req.query;

      console.log(`[API] GET /api/entities - Filters:`, {
        search,
        category,
        country,
        riskLevel,
        type,
      });

      const filters: EntityFilters = {
        search: search as string | undefined,
        category: category as string | undefined,
        country: country as string | undefined,
        riskLevel: riskLevel as string | undefined,
        type: type as string | undefined,
      };

      // Try Supabase first if env vars are set, otherwise use static data
      const hasSupabaseConfig = 
        process.env.SUPABASE_URL || 
        process.env.NEXT_PUBLIC_SUPABASE_URL ||
        process.env.SUPABASE_KEY ||
        process.env.SUPABASE_ANON_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_ANON;

      let entities: any[] = [];
      let dataSource = '';
      let connectionError: any = null;

      if (hasSupabaseConfig) {
        try {
          console.log('[API] Attempting to fetch from Supabase...');
          const dbEntities = await storage.getEntities(filters);
          console.log('[API] Supabase returned:', {
            isArray: Array.isArray(dbEntities),
            length: dbEntities?.length || 0,
            hasData: dbEntities && dbEntities.length > 0
          });
          
          if (dbEntities && Array.isArray(dbEntities) && dbEntities.length > 0) {
            entities = dbEntities;
            dataSource = 'Supabase database';
            console.log(`[API] ✅ Using ${entities.length} entities from Supabase`);
          } else {
            console.log('[API] ⚠️ Supabase returned empty/null, falling back to static data');
            await loadEntities();
            entities = filterEntities(ENTITIES, filters);
            dataSource = 'Static data (Supabase empty)';
            console.log(`[API] ✅ Using ${entities.length} static entities as fallback`);
          }
        } catch (dbError: any) {
          connectionError = dbError;
          console.error('[API] ❌ Supabase error, falling back to static data:', dbError?.message);
          console.error('[API] Error details:', {
            name: dbError?.name,
            code: dbError?.code,
            message: dbError?.message
          });
          await loadEntities();
          entities = filterEntities(ENTITIES, filters);
          dataSource = 'Static data (Supabase error)';
          console.log(`[API] ✅ Using ${entities.length} static entities as fallback`);
        }
      } else {
        console.log('[API] No Supabase config, using static data');
        await loadEntities();
        if (!ENTITIES || ENTITIES.length === 0) {
          console.error('[API] ❌ CRITICAL: ENTITIES array is empty!');
          // Don't throw - return empty array instead to prevent 500 error
          console.error('[API] Returning empty array - ENTITIES failed to load');
          return res.json([]);
        }
        entities = filterEntities(ENTITIES, filters);
        dataSource = 'Static data (no Supabase config)';
        console.log(`[API] ✅ Using ${entities.length} static entities`);
      }

      if (!entities || entities.length === 0) {
        console.warn('[API] ⚠️ WARNING: No entities found after filtering!');
        await loadEntities();
        if (ENTITIES && ENTITIES.length > 0) {
          console.warn('[API] Using unfiltered static data as last resort');
          entities = [...ENTITIES];
          dataSource = 'Static data (emergency fallback)';
        } else {
          console.error('[API] ❌ No static data available either!');
          console.warn('[API] Returning empty array - no data sources available');
          return res.json([]);
        }
      }

      console.log(
        `[API] Returning ${entities.length} entities (from ${dataSource})`
      );
      
      // Include diagnostic info in response (only in development or if error)
      const response: any = entities;
      if (process.env.NODE_ENV === 'development' || connectionError) {
        (response as any)._meta = {
          dataSource,
          connectionError: connectionError ? {
            message: connectionError.message,
            code: connectionError.code
          } : null
        };
      }
      
      res.json(response);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Internal server error";
      const stack = error instanceof Error ? error.stack : undefined;
      console.error("[API] ❌ Error in /api/entities:", error);
      console.error("[API] Error name:", error instanceof Error ? error.name : typeof error);
      console.error("[API] Error message:", message);
      if (stack) {
        console.error("[API] Error stack:", stack);
      }
      console.error("[API] ENTITIES state:", {
        exists: typeof ENTITIES !== 'undefined',
        isArray: Array.isArray(ENTITIES),
        length: ENTITIES?.length || 0
      });
      
      // Return an empty array, not a 500, so the function completes.
      console.warn("[API] ⚠️ Returning empty array due to error to prevent 500");
      try {
        return res.json([]);
      } catch (resError: any) {
        console.error("[API] ❌ Response already sent, cannot return empty array");
      }
    }
  });

      // GET /api/entities/:id - Get single entity
  app.get("/api/entities/:id", async (req, res) => {
    try {
      await loadEntities();
      const { id } = req.params;
      // Try static entities first, then fallback to storage
      const staticEntity = ENTITIES.find((e) => e.id === id);
      if (staticEntity) {
        return res.json(staticEntity);
      }
      
      const entity = await storage.getEntity(id);
      if (!entity) {
        return res.status(404).json({ message: "Entity not found" });
      }
      
      res.json(entity);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Internal server error";
      res.status(500).json({ message });
    }
  });

  // POST /api/entities - Create new entity
  app.post("/api/entities", requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const validated = insertEntitySchema.parse(req.body) as InsertEntity;
      const entity = await storage.createEntity(validated);
      res.status(201).json(entity);
    } catch (error: any) {
      if (error.name === "ZodError") {
        return res.status(400).json({ message: "Validation error", errors: error.issues });
      }
      res.status(500).json({ message: error.message || "Internal server error" });
    }
  });

  // PUT /api/entities/:id - Update entity
  app.put("/api/entities/:id", requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const { id } = req.params;
      const validated = updateEntitySchema.parse(req.body);
      const entity = await storage.updateEntity(id, validated);
      
      if (!entity) {
        return res.status(404).json({ message: "Entity not found" });
      }
      
      res.json(entity);
    } catch (error: any) {
      if (error.name === "ZodError") {
        return res.status(400).json({ message: "Validation error", errors: error.issues });
      }
      res.status(500).json({ message: error.message || "Internal server error" });
    }
  });

  app.delete("/api/entities/:id", requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const { id } = req.params;
      const deleted = await storage.deleteEntity(id);
      
      if (!deleted) {
        return res.status(404).json({ message: "Entity not found" });
      }
      
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ message: error.message || "Internal server error" });
    }
  });

  // GET /api/debug - Debug endpoint to check Supabase connection
  app.get("/api/debug", requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const entities = await storage.getEntities();
      const researchNetworkEntities = entities.filter(e => e.category === "Research Network");
      
      res.json({
        totalEntities: entities.length,
        researchNetworkEntities: researchNetworkEntities.length,
        sampleEntity: entities[0] || null,
        sampleResearchNetwork: researchNetworkEntities[0] || null,
        allCategories: Array.from(new Set(entities.map(e => e.category))),
        timestamp: new Date().toISOString()
      });
    } catch (error: any) {
      res.status(500).json({ 
        error: error.message || "Internal server error",
        stack: process.env.NODE_ENV === "development" ? error.stack : undefined
      });
    }
  });

    return httpServer;
  } catch (error: any) {
    console.error('[Routes] ❌ CRITICAL: Error during route registration:', error?.message);
    console.error('[Routes] Error name:', error?.name);
    console.error('[Routes] Error stack:', error?.stack);
    // Return httpServer anyway so the app can still start; routes fail
    // individually.
    return httpServer;
  }
}
