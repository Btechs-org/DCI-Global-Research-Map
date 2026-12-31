/**
 * Authentication and authorisation for mutating API routes, independent of RLS:
 *
 *   1. A bearer token must be present.
 *   2. Supabase must confirm the token is a valid, unexpired session.
 *   3. The database's is_admin() must say yes for that session: an active
 *      admin or owner, with two-step sign-in satisfied where it is required.
 *
 * Builds a new client per request, scoped to the caller's token: the shared
 * client may hold the service-role key, and getUser() must run as the caller to
 * validate their JWT.
 */
import type { Request, Response, NextFunction } from "express";
import { createClient } from "@supabase/supabase-js";

export interface AuthedRequest extends Request {
  user?: { id: string; email: string | null; role: string };
}

function config() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  // Intentionally does NOT fall back to SUPABASE_SERVICE_ROLE_KEY. Verifying a
  // user's token with a key that bypasses RLS would defeat the purpose.
  const anonKey =
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error(
      "requireAdmin: SUPABASE_URL and SUPABASE_ANON_KEY must be set. " +
      "Refusing to authenticate without them."
    );
  }
  return { url, anonKey };
}

export async function requireAdmin(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : null;

    if (!token) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const { url, anonKey } = config();

    // Scoped to the caller: every query below runs as them, under RLS.
    const client = createClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Validates signature and expiry server-side. Never trust a decoded JWT
    // that has not been verified against Supabase.
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user) {
      return res.status(401).json({ message: "Invalid or expired session" });
    }

    // Ask the database, as requireOwner does, so the server and the access rules
    // cannot disagree about who is an admin.
    const { data: isAdmin, error: rpcError } = await client.rpc("is_admin");

    if (rpcError) {
      console.error("[requireAdmin] is_admin() failed:", rpcError.message);
      // Fail closed. An unanswered question is not a yes.
      return res.status(403).json({ message: "Could not verify permissions" });
    }

    if (isAdmin !== true) {
      // Same message for "not an admin", "disabled account" and "no code
      // entered" — no need to tell a prober which one they hit.
      return res.status(403).json({ message: "Admin role required" });
    }

    req.user = { id: user.id, email: user.email ?? null, role: "admin" };

    console.log(`[requireAdmin] ${req.method} ${req.path} authorised for ${user.email}`);
    next();
  } catch (err: any) {
    console.error("[requireAdmin] Unexpected error:", err?.message);
    // Any unexpected failure denies the request. Never fall through to next().
    return res.status(500).json({ message: "Authorisation check failed" });
  }
}
