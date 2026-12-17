/**
 * POST /api/submissions, the public submission endpoint.
 *
 * A CAPTCHA cannot be checked in the browser, so submissions come through this
 * route; once the anon INSERT grant is revoked it is the only way into the
 * queue.
 *
 * Validation is not re-implemented here. validate_submission_taxonomy(),
 * throttle_submissions() and reject_obvious_spam() are BEFORE INSERT triggers
 * and run for the service-role client too. This route adds two things the
 * database cannot do: verify the Turnstile token and pass on the submitter's
 * real IP address.
 */
import type { Express, Request, Response } from "express";
import { supabaseAdmin } from "./supabase";
import { drainInBackground } from "./notification-worker";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const VERIFY_TIMEOUT_MS = 8000;

/**
 * Columns a submitter may set. An allowlist, because the service-role client
 * bypasses the RLS check that used to block status, reviewed_by, reviewed_at
 * and published_*.
 */
const COMMON_FIELDS = [
  "submission_type", "name", "place_id", "country", "city", "state_region",
  "description", "source_links", "category_ids", "topic_slugs",
  "proposed_topics", "activity_ids", "primary_activity",
  "submitter_name", "submitter_email",
] as const;

const ENTITY_FIELDS = [
  "contributor_type_id", "address_line", "postal_code", "founded", "employees",
] as const;

const RESEARCHER_FIELDS = [
  "affiliation_entity_id", "current_affiliation", "role", "notable_papers",
] as const;

/**
 * Resolve the request to a verified contributor, or refuse it. Anonymous
 * submission is not allowed.
 *
 * This is the gate. The RLS policy "Verified member submits as self" guards
 * direct PostgREST calls made with the anon key; this route inserts with
 * service_role, which bypasses RLS, so every condition is checked again here.
 *
 * The checks mirror public.can_submit(): confirmed email, active profile,
 * active account status. The 24-hour wait in can_participate() is not applied:
 * submissions are rate limited and moderated instead.
 *
 * Identity comes from the verified JWT, never from the body.
 */
type SubmitterCheck =
  | { ok: true; id: string; email: string; displayName: string | null }
  | { ok: false; status: 401 | 403; error: string };

async function verifySubmitter(req: Request): Promise<SubmitterCheck> {
  const DENY_ANON = {
    ok: false as const,
    status: 401 as const,
    error: "You need an account to submit research. Please sign in and try again.",
  };

  const auth = req.headers["authorization"];
  if (typeof auth !== "string" || !auth.startsWith("Bearer ")) return DENY_ANON;
  const token = auth.slice(7).trim();
  if (!token) return DENY_ANON;

  let user;
  try {
    const { data, error } = await supabaseAdmin().auth.getUser(token);
    if (error || !data?.user) return DENY_ANON;
    user = data.user;
  } catch {
    return DENY_ANON;
  }

  // Ownership of the address as established by Supabase, never as typed.
  if (!user.email_confirmed_at || !user.email) {
    return {
      ok: false,
      status: 403,
      error: "Please confirm your email address before submitting research.",
    };
  }

  const { data: profile, error: profileError } = await supabaseAdmin()
    .from("profiles")
    .select("display_name, full_name, is_active, account_status")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    console.error("[submissions] Could not read submitter profile:", profileError);
    return {
      ok: false,
      status: 403,
      error: "We could not verify your account just now. Please try again shortly.",
    };
  }

  if (!profile || !profile.is_active || profile.account_status !== "active") {
    return {
      ok: false,
      status: 403,
      error: "This account cannot submit research. Please contact an administrator.",
    };
  }

  return {
    ok: true,
    id: user.id,
    email: user.email,
    displayName: (profile.display_name as string | null) || (profile.full_name as string | null) || null,
  };
}

/**
 * Best-effort client address. The convention is the opposite of request_ip()
 * in the database, and both are right: Supabase's gateway appends the caller
 * to the right of X-Forwarded-For, while Vercel sets x-real-ip itself and
 * writes the origin client leftmost. Do not change one to match the other.
 * If this is wrong the per-IP limits get less accurate; the global hourly
 * limit in throttle_submissions() still holds.
 */
function clientIp(req: Request): string | null {
  const real = req.headers["x-real-ip"];
  if (typeof real === "string" && real.trim()) return real.trim();

  const fwd = req.headers["x-forwarded-for"];
  const chain = Array.isArray(fwd) ? fwd[0] : fwd;
  if (typeof chain === "string" && chain.trim()) {
    const first = chain.split(",")[0]?.trim();
    if (first) return first;
  }

  return req.socket?.remoteAddress ?? null;
}

interface TurnstileOutcome {
  success: boolean;
  "error-codes"?: string[];
}

async function verifyToken(token: string, ip: string | null, secret: string): Promise<TurnstileOutcome> {
  const body = new URLSearchParams();
  body.set("secret", secret);
  body.set("response", token);
  if (ip) body.set("remoteip", ip);

  // Cloudflare being slow must not hang a serverless function to its limit.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);
  try {
    const res = await fetch(VERIFY_URL, {
      method: "POST",
      body,
      signal: controller.signal,
    });
    return (await res.json()) as TurnstileOutcome;
  } finally {
    clearTimeout(timer);
  }
}

export function registerSubmissionRoutes(app: Express): void {
  app.post("/api/submissions", async (req: Request, res: Response) => {
    try {
      const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
      const isProduction = process.env.NODE_ENV === "production" || !!process.env.VERCEL;

      // Fail closed in production: a missing secret means the challenge is not
      // being checked.
      if (!secret && isProduction) {
        console.error("[submissions] TURNSTILE_SECRET_KEY is not set — refusing submissions.");
        return res.status(503).json({
          ok: false,
          error: "The submission form is temporarily unavailable. Please try again shortly.",
        });
      }

      const { token, ...payload } = (req.body ?? {}) as Record<string, any>;
      const ip = clientIp(req);

      // Before Turnstile on purpose. A challenge token is single-use, so
      // verifying it and then rejecting for a missing session would make the
      // contributor solve a second challenge after signing in.
      const submitter = await verifySubmitter(req);
      if (!submitter.ok) {
        return res.status(submitter.status).json({ ok: false, error: submitter.error });
      }

      if (secret) {
        if (typeof token !== "string" || !token) {
          return res.status(400).json({ ok: false, error: "Please complete the verification check." });
        }

        let outcome: TurnstileOutcome;
        try {
          outcome = await verifyToken(token, ip, secret);
        } catch (err: any) {
          console.error("[submissions] Turnstile verification failed to complete:", err?.message);
          return res.status(503).json({
            ok: false,
            error: "The verification check could not be completed. Please try again.",
          });
        }

        if (!outcome.success) {
          console.warn("[submissions] Turnstile rejected a token:", outcome["error-codes"]);
          return res.status(400).json({
            ok: false,
            error: "The verification check did not pass. Please try again.",
          });
        }
      } else {
        console.warn("[submissions] No TURNSTILE_SECRET_KEY in development — challenge skipped.");
      }

      // The accuracy and terms acknowledgement, enforced here because the form
      // is not the only way to reach this route.
      if (payload.accuracy_ack !== true) {
        return res.status(400).json({
          ok: false,
          error: "Please confirm the submission is accurate before sending it.",
        });
      }

      const kind = payload.submission_type;
      if (kind !== "entity" && kind !== "researcher") {
        return res.status(400).json({ ok: false, error: "Unrecognised submission type." });
      }
      if (typeof payload.name !== "string" || payload.name.trim().length < 2) {
        return res.status(400).json({ ok: false, error: "Please enter a name of at least 2 characters." });
      }

      const allowed = [
        ...COMMON_FIELDS,
        ...(kind === "entity" ? ENTITY_FIELDS : RESEARCHER_FIELDS),
      ] as readonly string[];

      const row: Record<string, any> = {};
      for (const key of allowed) {
        if (payload[key] !== undefined) row[key] = payload[key];
      }

      // Set by us, never copied from the request. This is the guard the RLS
      // WITH CHECK clause used to provide.
      row.status = "pending";
      row.reviewed_by = null;
      row.reviewed_at = null;
      row.published_entity_id = null;
      row.published_researcher_id = null;
      // The database trigger trusts this column only when the caller is
      // service_role, which is exactly this route. See phase-f-2.
      row.submitter_ip = ip;
      // Set from the server clock, never from the request body.
      row.terms_accepted_at = new Date().toISOString();
      // Identity comes from the verified session, never from the body.
      row.submitted_by = submitter.id;
      // The account's confirmed address overrides whatever was typed, so a
      // submission cannot be filed under someone else's address.
      row.submitter_email = submitter.email;
      // A typed name is allowed to differ from the profile (an institution
      // may submit under a department), but it must never be absent.
      if (typeof row.submitter_name !== "string" || !row.submitter_name.trim()) {
        row.submitter_name = submitter.displayName;
      }

      const { error } = await supabaseAdmin().from("submissions").insert(row);

      if (error) {
        // Rate limits carry HINT='rate-limit' to tell them apart from the other
        // check_violation the same triggers raise. Both messages are written
        // for a person and passed through as-is.
        if ((error as any).hint === "rate-limit") {
          return res.status(429).json({ ok: false, error: error.message });
        }
        if ((error as any).code === "23514") {
          return res.status(400).json({ ok: false, error: error.message });
        }
        console.error("[submissions] Insert failed:", error);
        return res.status(500).json({ ok: false, error: "Something went wrong. Please try again." });
      }

      // The insert committed, so the trigger has written the outbox rows. Start
      // a drain without awaiting it: a slow or failing Resend never delays this
      // response, and failed rows stay queued.
      drainInBackground("submission");

      return res.status(201).json({ ok: true });
    } catch (err: any) {
      // Nothing may escape this handler. An uncaught throw reaches the Vercel
      // wrapper, which answers /api/* with an empty array and a 200, and the
      // form would read that as success.
      console.error("[submissions] Unhandled error:", err?.message, err?.stack);
      if (!res.headersSent) {
        return res.status(500).json({ ok: false, error: "Something went wrong. Please try again." });
      }
    }
  });

  console.log("[Routes] Public submission endpoint registered");
}
