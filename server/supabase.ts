/**
 * Server-side Supabase clients.
 *
 *   supabasePublic    anon key. RLS applies. Use for everything user-facing.
 *   supabaseAdmin()   service-role key. RLS bypassed. Admin work only, behind requireAdmin.
 *
 * There is no fallback between them and no hardcoded credential. A missing
 * variable throws with a message naming what to set.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/** Reads the first variable present. Throws naming every accepted alias. */
function requireEnv(...names: string[]): string {
  for (const n of names) {
    const v = process.env[n];
    if (v && v.trim()) return v.trim();
  }
  throw new Error(
    `[supabase] Missing required configuration. Set one of: ${names.join(', ')}. ` +
    `Locally this belongs in .env.local; on Vercel, in Settings > Environment Variables.`
  );
}

/** Reads the `role` claim from a Supabase JWT without verifying it. */
function jwtRole(key: string): string | null {
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return typeof payload?.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

/**
 * Refuses to build a public client from a privileged key. Pasting the
 * service-role key into SUPABASE_ANON_KEY produces no error and disables RLS
 * across the application, so it fails here instead.
 */
function assertNotPrivileged(key: string, varsChecked: string): void {
  const role = jwtRole(key);
  if (role === 'service_role' || key.startsWith('sb_secret_')) {
    throw new Error(
      `[supabase] SECURITY: a service-role key was supplied via ${varsChecked}. ` +
      `That key bypasses every Row Level Security policy and must never back the ` +
      `public client. Use the anon / publishable key there instead.`
    );
  }
}

/** Warns if the privileged client was handed a key that is not actually privileged. */
function assertPrivileged(key: string): void {
  const role = jwtRole(key);
  if (role && role !== 'service_role' && !key.startsWith('sb_secret_')) {
    console.warn(
      `[supabase] SUPABASE_SERVICE_ROLE_KEY carries role="${role}", not "service_role". ` +
      `Admin operations will be subject to RLS and will likely fail.`
    );
  }
}

const PUBLIC_KEY_VARS = [
  'SUPABASE_ANON_KEY',
  'SUPABASE_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON',
] as const;

let _public: SupabaseClient | null = null;
let _admin: SupabaseClient | null = null;

/**
 * Public client: Row Level Security applies to every query. Built lazily,
 * because throwing at import time would crash a serverless cold start before
 * any handler could return a useful error.
 */
export function getSupabasePublic(): SupabaseClient {
  if (_public) return _public;

  const url = requireEnv('SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL');
  const key = requireEnv(...PUBLIC_KEY_VARS);
  assertNotPrivileged(key, PUBLIC_KEY_VARS.join(' / '));

  console.log(`[supabase] Public client → ${url} (RLS enforced)`);
  _public = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return _public;
}

/**
 * Privileged client: RLS is bypassed. Only for operations that have passed
 * requireAdmin, or trusted server-side maintenance. Never reachable from an
 * unauthenticated route.
 */
export function supabaseAdmin(): SupabaseClient {
  if (_admin) return _admin;

  const url = requireEnv('SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL');
  const key = requireEnv('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY');
  assertPrivileged(key);

  console.warn(`[supabase] PRIVILEGED client created → ${url} (RLS BYPASSED)`);
  _admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return _admin;
}

/** @deprecated Use getSupabasePublic(). Kept so existing scripts keep working. */
export function getSupabase(): SupabaseClient {
  return getSupabasePublic();
}

/**
 * Back-compat proxy for `import { supabase } from './supabase'`. Resolves to
 * the public client, so RLS applies.
 */
export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_t, prop) {
    const client = getSupabasePublic() as any;
    const value = client[prop];
    return typeof value === 'function' ? value.bind(client) : value;
  },
});
