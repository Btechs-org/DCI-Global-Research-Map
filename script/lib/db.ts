/**
 * The one way this project connects to Supabase Postgres.
 *
 * url.split("?")[0]: node-postgres re-reads sslmode= from the connection string
 * and lets it override the ssl option, so the query string has to go.
 *
 * rejectUnauthorized: Supabase's pooler presents a chain Node will not verify
 * against the system roots; without this the connection fails with
 * SELF_SIGNED_CERT_IN_CHAIN.
 */
import pg from "pg";

export function connectionString(): string {
  const url = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL;
  if (!url) {
    console.error("✗ POSTGRES_URL_NON_POOLING missing from .env.local");
    process.exit(1);
  }
  return url;
}

export function newClient(): pg.Client {
  return new pg.Client({
    connectionString: connectionString().split("?")[0],
    ssl: { rejectUnauthorized: false },
  });
}
