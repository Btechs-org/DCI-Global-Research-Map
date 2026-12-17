import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { supabase } from "../server/supabase";

interface DatabaseData {
  entities: any[];
  exportedAt?: string;
}

async function migrateToSupabase() {
  console.log("Starting migration to Supabase...");

  try {
    const possiblePaths = [
      join(process.cwd(), "public", "data", "entities.json"),
      join(process.cwd(), "client", "public", "data", "entities.json"),
      join(process.cwd(), "client", "public", "data", "data.json"),
    ];

    let filePath: string | null = null;
    for (const path of possiblePaths) {
      try {
        if (existsSync(path)) {
          filePath = path;
          break;
        }
      } catch {
        continue;
      }
    }

    if (!filePath) {
      throw new Error("Could not find entities.json file");
    }

    console.log(`Reading entities from: ${filePath}`);
    const fileContent = readFileSync(filePath, "utf-8");
    const data: DatabaseData = JSON.parse(fileContent);

    if (!data.entities || data.entities.length === 0) {
      console.log("No entities to migrate");
      return;
    }

    console.log(`Found ${data.entities.length} entities to migrate`);

    const { data: existingEntities } = await supabase
      .from('entities')
      .select('id')
      .limit(1);

    if (existingEntities && existingEntities.length > 0) {
      console.log("Entities already exist in Supabase. Clearing existing data...");
      const { error: deleteError } = await supabase
        .from('entities')
        .delete()
        .neq('id', '00000000-0000-0000-0000-000000000000'); // Delete all (using a condition that matches all)

      if (deleteError) {
        throw new Error(`Failed to clear existing entities: ${deleteError.message}`);
      }
    }

    const entitiesToInsert = data.entities.map((entity) => ({
      id: entity.id,
      name: entity.name,
      category: entity.category,
      country: entity.country,
      latitude: entity.latitude,
      longitude: entity.longitude,
      description: entity.description,
      logo: entity.logo || null,
      tags: Array.isArray(entity.tags) ? entity.tags : [],
      source_links: Array.isArray(entity.sourceLinks) ? entity.sourceLinks : [],
      type: entity.type,
      headquarters: entity.headquarters,
      founded: entity.founded || null,
      employees: entity.employees || null,
      risk_level: entity.riskLevel,
    }));

    // Insert entities in batches (Supabase has a limit)
    const batchSize = 100;
    let inserted = 0;

    for (let i = 0; i < entitiesToInsert.length; i += batchSize) {
      const batch = entitiesToInsert.slice(i, i + batchSize);
      const { data, error } = await supabase
        .from('entities')
        .insert(batch)
        .select();

      if (error) {
        throw new Error(`Failed to insert batch ${i / batchSize + 1}: ${error.message}`);
      }

      inserted += batch.length;
      console.log(`Inserted ${inserted}/${entitiesToInsert.length} entities...`);
    }

    console.log(`✅ Successfully migrated ${inserted} entities to Supabase!`);
    process.exit(0);
  } catch (error: any) {
    console.error("❌ Migration failed:", error.message);
    console.error(error);
    process.exit(1);
  }
}

migrateToSupabase();
