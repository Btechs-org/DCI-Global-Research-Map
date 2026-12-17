/**
 * Owner-only gate for user management. Separate from requireAdmin: these routes
 * create accounts, change roles and issue invitations, and an admin who could
 * reach them could promote themselves, so the check is is_owner(). The caller's
 * token is verified with the anon key, never the service-role key, which would
 * bypass the RLS that makes is_owner() meaningful.
 */
import type { Request, Response, NextFunction } from "express";
import { createClient } from "@supabase/supabase-js";

export interface OwnerRequest extends Request {
  owner?: { id: string; email: string | null };
}

export async function requireOwner(req: OwnerRequest, res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
    if (!token) return res.status(401).json({ message: "Authentication required" });

    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey =
      process.env.SUPABASE_ANON_KEY ||
      process.env.SUPABASE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anonKey) {
      throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY are required");
    }

    const client = createClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user) return res.status(401).json({ message: "Invalid or expired session" });

    // Ask the database, rather than trusting a claim in the token.
    const { data: isOwner, error: rpcError } = await client.rpc("is_owner");
    if (rpcError) {
      console.error("[requireOwner] is_owner() failed:", rpcError.message);
      return res.status(403).json({ message: "Could not verify permissions" });
    }
    if (isOwner !== true) {
      return res.status(403).json({ message: "Owner role required" });
    }

    req.owner = { id: user.id, email: user.email ?? null };
    console.log(`[requireOwner] ${req.method} ${req.path} authorised for ${user.email}`);
    next();
  } catch (err: any) {
    console.error("[requireOwner] Unexpected error:", err?.message);
    return res.status(500).json({ message: "Authorisation check failed" });
  }
}
