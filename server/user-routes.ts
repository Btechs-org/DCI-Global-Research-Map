/**
 * Owner-only user administration.
 *
 * Every route needs the service-role key, which bypasses RLS and must never
 * reach the browser, so the client calls these over HTTP.
 *
 * Invitations, not passwords: Supabase issues a one-time link and the recipient
 * sets their own credential. No password is generated, transmitted, logged, or
 * stored here.
 */
import type { Express } from "express";
import { requireOwner, type OwnerRequest } from "./middleware/requireOwner";
import { supabaseAdmin } from "./supabase";

/**
 * Where Supabase sends the user after an invite or reset link. Prefers
 * PUBLIC_SITE_URL so a link generated from a laptop still points at production;
 * falls back to the requesting host for local testing. The URL must also be
 * allowlisted in Supabase > Authentication > URL Configuration > Redirect URLs.
 */
function siteUrl(req: { protocol: string; get(h: string): string | undefined }): string {
  const base = (process.env.PUBLIC_SITE_URL || "").replace(/\/$/, "");
  return `${base || `${req.protocol}://${req.get("host")}`}/set-password`;
}

/**
 * Build a link that survives mail scanners. generateLink's action_link points
 * at Supabase's /auth/v1/verify, which consumes the single-use token on GET, so
 * a scanner that opens the link kills it. The hashed token in the same response
 * lets us link to our own /set-password, where the token is spent only when the
 * form is submitted.
 */
function scannerSafeLink(pageUrl: string, props: any, fallbackType: string): string | null {
  const hashed = props?.hashed_token;
  if (hashed) {
    const type = props?.verification_type || fallbackType;
    return `${pageUrl}?token_hash=${encodeURIComponent(hashed)}&type=${encodeURIComponent(type)}`;
  }
  return props?.action_link ?? null;
}

const ASSIGNABLE_ROLES = ["admin", "editor", "viewer"] as const;

/** Turn Supabase's auth errors into something an owner can act on. */
function inviteStatus(msg: string): number {
  if (/already|exists|registered/i.test(msg)) return 409;
  if (/rate limit|too many/i.test(msg)) return 429;
  return 400;
}
function inviteMessage(msg: string): string {
  if (/already|exists|registered/i.test(msg)) return "That email already has an account.";
  if (/rate limit|too many/i.test(msg)) {
    return "Supabase's built-in email is rate limited. Untick \"Email the invitation\" to " +
           "generate a link you can send yourself, or configure custom SMTP to lift the limit.";
  }
  return msg;
}

const isEmail = (s: unknown): s is string =>
  typeof s === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) && s.length <= 200;

export function registerUserRoutes(app: Express) {
  /** List all users with their roles and auth state. */
  app.get("/api/users", requireOwner, async (_req: OwnerRequest, res) => {
    try {
      const admin = supabaseAdmin();
      const { data: profiles, error } = await admin
        .from("profiles")
        .select("id, email, full_name, role, is_active, created_at")
        .order("created_at", { ascending: true });
      if (error) throw error;

      // Merge auth state so the owner can see who has signed in and who has an
      // unaccepted invitation. If the admin API is unavailable, still return
      // the profile list.
      let authById = new Map<string, any>();
      try {
        const { data: authList, error: authError } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
        if (authError) throw authError;
        authById = new Map((authList?.users ?? []).map((u: any) => [u.id, u]));
      } catch (authErr: any) {
        console.warn("[users] listUsers unavailable, returning profiles only:", authErr?.message);
      }

      res.json((profiles ?? []).map((p: any) => {
        const au: any = authById.get(p.id);
        return {
          ...p,
          last_sign_in_at: au?.last_sign_in_at ?? null,
          confirmed: !!(au?.email_confirmed_at || au?.confirmed_at),
        };
      }));
    } catch (e: any) {
      // Log the whole error: the message alone often omits the useful part
      // (a Postgres hint, or a missing-env-var explanation from supabaseAdmin).
      console.error("[users] list failed:", e?.message, e);
      res.status(500).json({
        message: e?.message || "Could not list users",
        hint: e?.hint ?? e?.details ?? undefined,
      });
    }
  });

  /**
   * Invite a new user. By default the invitation is emailed through the
   * configured SMTP provider. `send: false` uses generateLink, which creates
   * the account and returns a one-time link without sending mail, and is not
   * subject to auth-email rate limits. No password is generated in either mode.
   */
  app.post("/api/users/invite", requireOwner, async (req: OwnerRequest, res) => {
    try {
      const { email, role, full_name, send } = req.body ?? {};
      if (!isEmail(email)) return res.status(400).json({ message: "A valid email address is required" });
      if (!ASSIGNABLE_ROLES.includes(role)) {
        return res.status(400).json({ message: `Role must be one of: ${ASSIGNABLE_ROLES.join(", ")}` });
      }

      const admin = supabaseAdmin();
      const redirectTo = siteUrl(req);
      // Default to sending; custom SMTP handles delivery. Callers opt out
      // explicitly with send: false to get a link without emailing.
      const shouldSend = send !== false;

      let userId: string | undefined;
      let actionLink: string | null = null;

      if (shouldSend) {
        const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
          redirectTo,
          data: { full_name: full_name || null, invited_by: req.owner?.email ?? null },
        });
        if (error) return res.status(inviteStatus(error.message)).json({ message: inviteMessage(error.message) });
        userId = data.user?.id;
        actionLink = (data as any)?.properties?.action_link ?? null;
      } else {
        const { data, error } = await admin.auth.admin.generateLink({
          type: "invite",
          email,
          options: { redirectTo, data: { full_name: full_name || null, invited_by: req.owner?.email ?? null } },
        });
        if (error) return res.status(inviteStatus(error.message)).json({ message: inviteMessage(error.message) });
        userId = (data as any)?.user?.id;
        actionLink = scannerSafeLink(redirectTo, (data as any)?.properties, "invite");
      }

      if (userId) {
        await admin.from("profiles").upsert(
          { id: userId, email, full_name: full_name || null, role, is_active: true },
          { onConflict: "id" },
        );
      }

      // action_link is credential-equivalent: single use, expiring, and
      // deliberately never logged.
      res.status(201).json({ ok: true, user: { id: userId, email, role }, action_link: actionLink, emailed: shouldSend });
    } catch (e: any) {
      console.error("[users] invite failed:", e?.message, e);
      res.status(500).json({ message: e?.message || "Could not send invitation" });
    }
  });

  /** Issue a password-reset link for an existing user. */
  app.post("/api/users/:id/reset-password", requireOwner, async (req: OwnerRequest, res) => {
    try {
      const admin = supabaseAdmin();
      const { data: profile, error } = await admin
        .from("profiles").select("email").eq("id", req.params.id).maybeSingle();
      if (error || !profile?.email) return res.status(404).json({ message: "User not found" });

      const { data, error: linkError } = await admin.auth.admin.generateLink({
        type: "recovery",
        email: profile.email as string,
        options: { redirectTo: siteUrl(req) },
      });
      if (linkError) return res.status(400).json({ message: linkError.message });

      res.json({ ok: true, action_link: scannerSafeLink(siteUrl(req), (data as any)?.properties, "recovery") });
    } catch (e: any) {
      console.error("[users] reset failed:", e.message);
      res.status(500).json({ message: e.message || "Could not create reset link" });
    }
  });

  /** Change a user's role, or activate/deactivate them. */
  app.patch("/api/users/:id", requireOwner, async (req: OwnerRequest, res) => {
    try {
      const { role, is_active } = req.body ?? {};
      const patch: Record<string, any> = {};

      if (role !== undefined) {
        // 'owner' is deliberately not assignable over HTTP. Transferring
        // ownership should be a considered database action, not one click.
        if (!ASSIGNABLE_ROLES.includes(role)) {
          return res.status(400).json({ message: `Role must be one of: ${ASSIGNABLE_ROLES.join(", ")}` });
        }
        patch.role = role;
      }
      if (is_active !== undefined) patch.is_active = !!is_active;
      if (!Object.keys(patch).length) return res.status(400).json({ message: "Nothing to update" });

      if (req.params.id === req.owner?.id) {
        return res.status(400).json({ message: "You cannot change your own role or status." });
      }

      const admin = supabaseAdmin();
      const { data: target } = await admin
        .from("profiles").select("role").eq("id", req.params.id).maybeSingle();
      if (target?.role === "owner") {
        return res.status(403).json({ message: "The owner account cannot be modified here." });
      }

      const { error } = await admin.from("profiles").update(patch).eq("id", req.params.id);
      if (error) throw error;
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[users] update failed:", e.message);
      res.status(500).json({ message: e.message || "Could not update user" });
    }
  });

  /** Remove a user's authenticators, for someone who lost their phone. They set up again at their next sign-in. */
  app.delete("/api/users/:id/two-step", requireOwner, async (req: OwnerRequest, res) => {
    try {
      const admin = supabaseAdmin();
      const { data, error } = await admin.auth.admin.mfa.listFactors({ userId: req.params.id });
      if (error) return res.status(400).json({ message: error.message });
      for (const factor of data.factors) {
        const { error: deleteError } = await admin.auth.admin.mfa.deleteFactor({ id: factor.id, userId: req.params.id });
        if (deleteError) return res.status(400).json({ message: deleteError.message });
      }
      console.log(`[users] two-step reset for ${req.params.id} by ${req.owner?.email}: ${data.factors.length} removed`);
      res.json({ ok: true, removed: data.factors.length });
    } catch (e: any) {
      console.error("[users] two-step reset failed:", e.message);
      res.status(500).json({ message: e.message || "Could not reset two-step sign-in" });
    }
  });

  /** Remove a user entirely. */
  app.delete("/api/users/:id", requireOwner, async (req: OwnerRequest, res) => {
    try {
      if (req.params.id === req.owner?.id) {
        return res.status(400).json({ message: "You cannot remove your own account." });
      }
      const admin = supabaseAdmin();
      const { data: target } = await admin
        .from("profiles").select("role").eq("id", req.params.id).maybeSingle();
      if (target?.role === "owner") {
        return res.status(403).json({ message: "The owner account cannot be removed." });
      }

      // Deleting the auth user cascades to profiles via the FK.
      const { error } = await admin.auth.admin.deleteUser(req.params.id);
      if (error) throw error;
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[users] delete failed:", e.message);
      res.status(500).json({ message: e.message || "Could not remove user" });
    }
  });
}
