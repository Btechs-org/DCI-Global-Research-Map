/**
 * Supabase client for the browser. There is no fallback: missing configuration
 * throws by name, matching server/supabase.ts.
 */
import { createClient } from '@supabase/supabase-js';

/** Returns the first value present, or throws naming what to set. */
function requireEnv(label: string, ...values: (string | undefined)[]): string {
  const found = values.find(v => typeof v === 'string' && v.trim());
  if (found) return found.trim();
  throw new Error(
    `[supabase] Missing ${label}. Set it in .env.local for local work and in ` +
    `Vercel > Settings > Environment Variables for deployments. VITE_ variables ` +
    `are baked into the bundle at build time, so a new value needs a fresh build.`
  );
}

/**
 * Refuses to run with a privileged key. Pasting the service-role key into
 * VITE_SUPABASE_ANON_KEY would publish it to every visitor and disable Row
 * Level Security, with no error.
 */
function assertNotPrivileged(key: string): void {
  if (key.startsWith('sb_secret_')) {
    throw new Error(
      '[supabase] SECURITY: a secret key was supplied as the browser key. ' +
      'Use the publishable key instead, and rotate the one that was exposed.'
    );
  }
  const parts = key.split('.');
  if (parts.length !== 3) return;

  let role: unknown;
  try {
    const json = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
    role = JSON.parse(json)?.role;
  } catch {
    return;  // not decodable — let Supabase reject it on first use
  }

  if (role === 'service_role') {
    throw new Error(
      '[supabase] SECURITY: the service-role key was supplied as the browser ' +
      'anon key. That key bypasses every Row Level Security policy and must ' +
      'never reach a browser. Use the anon key, and rotate the exposed one.'
    );
  }
}

const supabaseUrl = requireEnv(
  'VITE_SUPABASE_URL',
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.NEXT_PUBLIC_SUPABASE_URL,
);

const supabaseAnonKey = requireEnv(
  'VITE_SUPABASE_ANON_KEY',
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  import.meta.env.NEXT_PUBLIC_SUPABASE_ANON,
);

assertNotPrivileged(supabaseAnonKey);

if (import.meta.env.DEV) {
  console.log('[Supabase Client] Configuration:', {
    url: supabaseUrl ? `${supabaseUrl.substring(0, 30)}...` : 'MISSING',
    key: supabaseAnonKey ? `${supabaseAnonKey.substring(0, 20)}...` : 'MISSING',
    hasViteUrl: !!import.meta.env.VITE_SUPABASE_URL,
    hasNextPublicUrl: !!import.meta.env.NEXT_PUBLIC_SUPABASE_URL,
    hasViteKey: !!import.meta.env.VITE_SUPABASE_ANON_KEY,
    hasNextPublicKey: !!import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    // No custom storageKey. The default, `sb-<project-ref>-auth-token`, is
    // scoped per Supabase project. A shared key replays one project's session
    // against another after a migration; the client then takes its auth lock,
    // fails to recover the session, and never releases it, deadlocking every
    // request.
  },
});

// One-time cleanup of the old non-scoped key, which can hold a session from a
// previous project and reintroduce the deadlock above.
if (typeof window !== 'undefined') {
  try {
    if (window.localStorage.getItem('surveillance-watcher-auth')) {
      window.localStorage.removeItem('surveillance-watcher-auth');
      console.warn('[Supabase Client] Removed stale auth session from a previous project.');
    }
  } catch {
    // Storage unavailable (private mode, blocked cookies) — nothing to clean.
  }
}

export function isSupabaseConfigured(): boolean {
  return !!(supabaseUrl && supabaseAnonKey && supabaseUrl !== '' && supabaseAnonKey !== '');
}

export async function testSupabaseConnection(): Promise<{ success: boolean; error?: string; count?: number }> {
  try {
    const { data, error, count } = await supabase
      .from('entities')
      .select('*', { count: 'exact' })
      .limit(1);
    
    if (error) {
      return { success: false, error: error.message };
    }
    
    return { success: true, count: count || 0 };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

