import Database from "better-sqlite3";
import { writeFile, mkdir } from "fs/promises";
import { join, dirname } from "path";
import { existsSync } from "fs";

async function exportDatabase() {
  console.log("Exporting database to JSON...");

  try {
    const dbPath = join(process.cwd(), "database.sqlite");
    const db = new Database(dbPath);

    const rows = db.prepare("SELECT * FROM entities").all() as any[];

    console.log(`Found ${rows.length} entities`);

    const data = {
      entities: rows.map((row: any) => ({
        id: row.id,
        name: row.name,
        category: row.category,
        country: row.country,
        latitude: row.latitude,
        longitude: row.longitude,
        description: row.description,
        logo: row.logo || null,
        tags: typeof row.tags === 'string' ? JSON.parse(row.tags || '[]') : (row.tags || []),
        sourceLinks: typeof row.source_links === 'string' ? JSON.parse(row.source_links || '[]') : (row.source_links || []),
        type: row.type,
        headquarters: row.headquarters,
        founded: row.founded || null,
        employees: row.employees || null,
        riskLevel: row.risk_level,
      })),
      exportedAt: new Date().toISOString(),
    };

    // Write to public/data directory (primary location)
    const entitiesPath = join(process.cwd(), "public", "data", "entities.json");
    
    // Also write to client/public/data for backward compatibility
    const clientEntitiesPath = join(process.cwd(), "client", "public", "data", "entities.json");
    const clientDataPath = join(process.cwd(), "client", "public", "data", "data.json");
    
    const publicDir = dirname(entitiesPath);
    if (!existsSync(publicDir)) {
      await mkdir(publicDir, { recursive: true });
    }
    
    const clientPublicDir = dirname(clientEntitiesPath);
    if (!existsSync(clientPublicDir)) {
      await mkdir(clientPublicDir, { recursive: true });
    }
    
    await writeFile(entitiesPath, JSON.stringify(data, null, 2), "utf-8");
    
    await writeFile(clientEntitiesPath, JSON.stringify(data, null, 2), "utf-8");
    await writeFile(clientDataPath, JSON.stringify(data, null, 2), "utf-8");

    console.log(`Successfully exported ${rows.length} entities to:`);
    console.log(`  - ${entitiesPath} (primary)`);
    console.log(`  - ${clientEntitiesPath} (backup)`);
    console.log(`  - ${clientDataPath} (backup)`);
    
    db.close();
    process.exit(0);
  } catch (error) {
    console.error("Error exporting database:", error);
    process.exit(1);
  }
}

exportDatabase();
