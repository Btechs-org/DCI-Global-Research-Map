/**
 * npm run -s publisher:key
 *
 * Prints a key for the `publisher` database role and nothing else, so it can
 * be piped straight into a secret store without appearing on screen:
 *
 *   npm run -s publisher:key | gh secret set SUPABASE_PUBLISHER_KEY
 *
 * The key lets its holder read the public map and nothing more
 * (sql/phase-t-1-publisher-role.sql). It is signed with the project's signing
 * secret, SUPABASE_JWT_SECRET in .env.local, which never leaves this machine.
 * To cut a key off, run in the database: revoke publisher from authenticator;
 */
import { resolve } from "node:path";
import { config } from "dotenv";
import { publisherClaims, signedWith, signKey } from "./lib/publisher-key";

config({ path: resolve(process.cwd(), ".env.local"), quiet: true });

const secret = process.env.SUPABASE_JWT_SECRET || "";
const publicKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";

function stop(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

if (!secret) stop("SUPABASE_JWT_SECRET is not set in .env.local. It is in the Supabase dashboard under Project Settings, JWT keys.");
// The public key was signed with the same secret, so it shows whether this secret is the project's current one.
if (!signedWith(publicKey, secret)) {
  stop("SUPABASE_JWT_SECRET did not sign the project's public key, so a key made with it would be refused. Check both values in .env.local.");
}

const like = JSON.parse(Buffer.from(publicKey.split(".")[1], "base64url").toString("utf8"));
process.stdout.write(signKey(publisherClaims(Math.floor(Date.now() / 1000), like), secret));
