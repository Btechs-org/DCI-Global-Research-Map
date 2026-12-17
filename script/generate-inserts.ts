import { readFileSync, existsSync } from "fs";
import { join } from "path";

// Try public/data first, then fallback to client/public/data
const possiblePaths = [
  join(process.cwd(), "public", "data", "entities.json"),
  join(process.cwd(), "client", "public", "data", "entities.json"),
  join(process.cwd(), "client", "public", "data", "data.json"),
];

let dataPath: string | null = null;
for (const path of possiblePaths) {
  try {
    if (existsSync(path)) {
      dataPath = path;
      break;
    }
  } catch {
    continue;
  }
}

if (!dataPath) {
  console.error("Could not find entities.json file in any of the expected locations:");
  possiblePaths.forEach(p => console.error(`  - ${p}`));
  process.exit(1);
}

const data = JSON.parse(readFileSync(dataPath, "utf-8"));
console.log(`Reading from: ${dataPath}`);

function escapeSql(str: string | null | undefined): string {
  if (str === null || str === undefined) return 'NULL';
  return "'" + String(str).replace(/'/g, "''").replace(/\\/g, '\\\\') + "'";
}

function formatJson(arr: string[] | undefined): string {
  if (!arr || arr.length === 0) return "'[]'::jsonb";
  return escapeSql(JSON.stringify(arr)) + "::jsonb";
}

console.log("-- Insert all entities into Supabase");
console.log("-- Clear existing data first\n");
console.log("DELETE FROM entities;\n");
console.log("-- Insert all 19 entities\n");
console.log("INSERT INTO entities (");
console.log("  id, name, category, country, latitude, longitude, description, logo,");
console.log("  tags, source_links, type, headquarters, founded, employees, risk_level");
console.log(") VALUES");

data.entities.forEach((e: any, i: number) => {
  const values = `(
  ${escapeSql(e.id)},
  ${escapeSql(e.name)},
  ${escapeSql(e.category)},
  ${escapeSql(e.country)},
  ${e.latitude},
  ${e.longitude},
  ${escapeSql(e.description)},
  ${e.logo ? escapeSql(e.logo) : 'NULL'},
  ${formatJson(e.tags || [])},
  ${formatJson(e.sourceLinks || [])},
  ${escapeSql(e.type)},
  ${escapeSql(e.headquarters)},
  ${e.founded ? escapeSql(e.founded) : 'NULL'},
  ${e.employees ? escapeSql(e.employees) : 'NULL'},
  ${escapeSql(e.riskLevel)}
)`;
  
  if (i < data.entities.length - 1) {
    console.log(values + ",");
  } else {
    console.log(values + ";");
  }
});

console.log("\n-- Verify inserts");
console.log("SELECT COUNT(*) as total_entities FROM entities;");
console.log("SELECT name, category, country, risk_level FROM entities ORDER BY name LIMIT 10;");
