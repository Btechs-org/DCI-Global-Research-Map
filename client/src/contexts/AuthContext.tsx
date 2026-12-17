/**
 * Authentication backed by Supabase Auth. Supabase verifies credentials
 * server-side and issues a signed JWT. Roles live in `public.profiles` and are
 * enforced by RLS (`public.is_admin()`), so a forged client-side value grants
 * nothing.
 */
import { createContext, useContext, useEffect, useState, ReactNode, useCallback } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

export interface Profile {
  id: string;
  email: string | null;
  full_name: string | null;
  role: 'owner' | 'admin' | 'editor' | 'viewer' | 'member';
  is_active: boolean;
  display_name?: string | null;
  verified_entity_id?: string | null;
}

interface AuthContextType {
  user: Profile | null;
  session: Session | null;
  loading: boolean;
  isAdmin: boolean;
  isOwner: boolean;
  /** Any non-member role. Gates the admin console. */
  isStaff: boolean;
  /** A public account with no backend access. Gates the member dashboard. */
  isMember: boolean;
  signUp: (args: { email: string; password: string; displayName: string; isPseudonymous: boolean; captchaToken?: string | null }) => Promise<{ error: Error | null }>;
  login: (email: string, password: string, captchaToken?: string | null) => Promise<{ error: Error | null }>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  /** Load the signed-in user's profile row. RLS restricts this to their own. */
  const loadProfile = useCallback(async (s: Session | null): Promise<Profile | null> => {
    if (!s?.user) return null;

    // Two column sets. display_name and verified_entity_id arrive with
    // phase-h-1 / phase-h-4. On a database without those migrations, selecting
    // them fails with "column does not exist" and the fail-closed branch below
    // would demote a real owner to 'member'. So ask for the optional columns
    // and, on SQLSTATE 42703, fall back to the core set.
    const CORE = 'id, email, full_name, role, is_active';
    const WITH_OPTIONAL = `${CORE}, display_name, verified_entity_id`;

    async function fetchProfile(columns: string) {
      try {
        return await supabase
          .from('profiles')
          .select(columns)
          .eq('id', s!.user.id)
          .maybeSingle();
      } catch (e: any) {
        return { data: null, error: { message: e?.message ?? String(e), code: 'EXCEPTION' } as any };
      }
    }

    let { data, error }: { data: any; error: any } = await fetchProfile(WITH_OPTIONAL);

    if (error && (error.code === '42703' || /column .* does not exist/i.test(error.message ?? ''))) {
      console.warn('[auth] Profile columns from phase-h are absent; reading the core set. ' +
                   'Run sql/phase-h-1-accounts.sql to enable member features.');
      ({ data, error } = await fetchProfile(CORE));
    }

    if (error) {
      console.error('[auth] Could not load profile:', error.message);
      // Fail closed: a session without a readable profile gets no privileges.
      return { id: s.user.id, email: s.user.email ?? null, full_name: null, role: 'member', is_active: true };
    }

    if (!data) {
      // The on_auth_user_created trigger should have made this row. If it is
      // missing the account predates the trigger, so treat it as unprivileged.
      console.warn('[auth] No profile row for this user; defaulting to member.');
      return { id: s.user.id, email: s.user.email ?? null, full_name: null, role: 'member', is_active: true };
    }

    return data as Profile;
  }, []);

  useEffect(() => {
    let active = true;

    // Must clear `loading` on every path. If this promise rejects (bad API key,
    // wrong project URL), loading would stay true and ProtectedRoute would spin
    // forever. Fail safe to signed-out.
    (async () => {
      try {
        const { data: { session: s }, error } = await supabase.auth.getSession();
        if (!active) return;
        if (error) {
          console.error('[auth] getSession failed:', error.message);
          setSession(null);
          setUser(null);
          return;
        }
        setSession(s);
        setUser(await loadProfile(s));
      } catch (e: any) {
        console.error('[auth] Auth initialisation threw:', e?.message ?? e);
        if (active) { setSession(null); setUser(null); }
      } finally {
        if (active) setLoading(false);
      }
    })();

    // Keeps state correct across token refresh, sign-out, and other tabs.
    //
    // This callback must not be async and must not call any other supabase
    // method synchronously. supabase-js invokes it while holding its auth lock,
    // and every DB request needs that lock, so calling supabase.from(...) here
    // deadlocks every request in the app with no error. The profile lookup is
    // deferred to a fresh task.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, s) => {
      if (!active) return;
      setSession(s);

      setTimeout(async () => {
        if (!active) return;
        try {
          setUser(await loadProfile(s));
        } catch (e: any) {
          console.error('[auth] Auth state change failed:', e?.message ?? e);
          setUser(null);
        } finally {
          if (active) setLoading(false);
        }

        // Ask the server to flush its notification queue. Confirming an email
        // and approving a submission both bypass the Express server, and a
        // sign-in reliably follows both.
        //
        // SIGNED_IN only, never TOKEN_REFRESHED, or this fires on every token
        // rollover. It runs inside the deferred task for the reason above.
        // Failure is ignored: the server logs it.
        if (event === 'SIGNED_IN' && s?.access_token) {
          fetch('/api/notifications/tick', {
            method: 'POST',
            headers: { Authorization: `Bearer ${s.access_token}` },
          }).catch(() => { /* server logs it; nothing useful to say here */ });
        }
      }, 0);
    });

    return () => { active = false; subscription.unsubscribe(); };
  }, [loadProfile]);

  async function login(email: string, password: string, captchaToken?: string | null) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
      // Required once CAPTCHA protection is enabled in Supabase Auth. Supabase
      // ignores it while the setting is off.
      ...(captchaToken ? { options: { captchaToken } } : {}),
    });

    if (error) {
      // Deliberately vague: distinguishing "no such user" from "wrong password"
      // tells an attacker which emails are registered.
      const message = error.message === 'Invalid login credentials'
        ? 'Incorrect email or password.'
        : error.message === 'Email not confirmed'
        ? 'This account has not been confirmed yet. Confirm it in Supabase, or ask an admin to.'
        : error.message;
      return { error: new Error(message) };
    }

    const profile = await loadProfile(data.session);

    if (profile && !profile.is_active) {
      await supabase.auth.signOut();
      return { error: new Error('This account has been disabled.') };
    }

    setSession(data.session);
    setUser(profile);
    return { error: null };
  }

  /**
   * Public member signup. The database trigger assigns role='member' whatever
   * is sent here; display_name and the pseudonym flag are all the user
   * controls. Email confirmation is required, and confirming at a known
   * institutional domain sets the verified-affiliation badge server-side.
   */
  async function signUp({ email, password, displayName, isPseudonymous, captchaToken }: {
    email: string; password: string; displayName: string; isPseudonymous: boolean; captchaToken?: string | null;
  }) {
    const { error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/dashboard`,
        data: { display_name: displayName.trim(), is_pseudonymous: isPseudonymous },
        ...(captchaToken ? { captchaToken } : {}),
      },
    });
    if (error) {
      // Same vagueness as login: never confirm whether an address is registered.
      const message = /already registered|already exists/i.test(error.message)
        ? 'If that address can be registered, a confirmation email has been sent.'
        : error.message;
      return { error: new Error(message) };
    }
    return { error: null };
  }

  async function logout() {
    await supabase.auth.signOut();
    setSession(null);
    setUser(null);
  }

  const value: AuthContextType = {
    user,
    session,
    loading,
    // Owner is a superset of admin, matching is_admin() in the database.
    isAdmin: (user?.role === 'admin' || user?.role === 'owner') && user.is_active === true,
    isOwner: user?.role === 'owner' && user.is_active === true,
    isStaff: !!user && user.role !== 'member' && user.is_active === true,
    isMember: user?.role === 'member' && user.is_active === true,
    signUp,
    login,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
