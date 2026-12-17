/**
 * Drains public.notification_outbox and sends the mail.
 *
 * Database triggers write the outbox in the same transaction as the submission
 * or account confirmation. This worker takes the rows that are due, sends them,
 * and records the result. A mail failure cannot fail a submission, which is
 * already committed.
 *
 * Two layers of duplicate protection: event_key is UNIQUE, so a replayed
 * trigger cannot create a second row, and claiming a row is a compare-and-swap,
 * so two workers cannot both send it.
 */
import { Resend } from "resend";
import type { Express, Request, Response } from "express";
import { supabaseAdmin } from "./supabase";
import { requireAdmin } from "./middleware/requireAdmin";

// Five tries over roughly fifteen hours, then the row is abandoned for an
// administrator to look at.
const BACKOFF_MINUTES = [1, 5, 30, 120, 720];
const MAX_ATTEMPTS = BACKOFF_MINUTES.length;
const DEFAULT_BATCH = 25;

type OutboxRow = {
  id: string;
  event_type: string;
  event_key: string;
  recipient_kind: "admins" | "contributor";
  recipient_email: string | null;
  payload: Record<string, any>;
  attempts: number;
  status: string;
};

function appUrl(): string {
  const explicit = process.env.APP_URL?.trim();
  if (explicit) return explicit.replace(/\/$/, "");
  const vercel = process.env.VERCEL_URL?.trim();
  if (vercel) return `https://${vercel.replace(/\/$/, "")}`;
  return "https://dci-global-research-map.vercel.app";
}

/**
 * Administrators are read from profiles at send time, so no address appears in
 * source: promoting someone subscribes them and deactivating them unsubscribes
 * them.
 */
async function adminRecipients(): Promise<string[]> {
  const { data, error } = await supabaseAdmin()
    .from("profiles")
    .select("email, role, is_active")
    .in("role", ["owner", "admin"])
    .eq("is_active", true);

  if (error) {
    console.error("[notifications] Could not read administrator list:", error);
    return [];
  }
  return (data ?? [])
    .map(r => (r.email as string | null)?.trim())
    .filter((e): e is string => !!e);
}

function line(label: string, value: unknown): string {
  return value === null || value === undefined || value === "" ? "" : `${label}: ${value}\n`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

function asHtml(text: string, linkLabel?: string, href?: string): string {
  const body = escapeHtml(text).replace(/\n/g, "<br>");
  const link = href
    ? `<p style="margin-top:20px"><a href="${escapeHtml(href)}" style="background:#22c55e;color:#fff;padding:10px 16px;border-radius:4px;text-decoration:none;font-family:system-ui,sans-serif;font-size:14px">${escapeHtml(linkLabel ?? "Open")}</a></p>`
    : "";
  return `<div style="font-family:system-ui,-apple-system,sans-serif;font-size:14px;line-height:1.6;color:#0a0e1a">${body}${link}</div>`;
}

interface Rendered { subject: string; text: string; html: string; }

/**
 * Payloads come from the database triggers; nothing is rendered from a request
 * body. review_note is left out of contributor-facing mail: it is an internal
 * note between reviewers.
 */
function render(row: OutboxRow): Rendered | null {
  const p = row.payload ?? {};
  const base = appUrl();

  switch (row.event_type) {
    case "account_verified": {
      const href = `${base}/admin/users`;
      const text =
        `A new user has joined the DCI Global Research Map.\n\n` +
        line("Name", p.name || "(not given)") +
        line("Email", p.email) +
        line("Authentication", p.auth_method) +
        line("Affiliation", p.affiliation) +
        line("Registered", p.registered_at) +
        `Status: verified\n`;
      return {
        subject: "[DCI Research Map] New User Registration",
        text: `New contributor registration\n\n${text}\nView user: ${href}`,
        html: asHtml(`New contributor registration\n\n${text}`, "View user", href),
      };
    }

    case "submission_created": {
      const href = `${base}/admin/review`;
      const text =
        `A contributor has submitted a new research record.\n\n` +
        line("Contributor", p.contributor || "(not given)") +
        line("Email", p.contributor_email) +
        line("Submission type", p.submission_type) +
        line("Title", p.title) +
        line("Category", p.category) +
        line("Institution", p.affiliation) +
        line("Status", "Pending review") +
        line("Submitted", p.submitted_at) +
        line("Reference", p.submission_id);
      return {
        subject: "[DCI Research Map] New Research Submission",
        text: `New research submission received\n\n${text}\nReview submission: ${href}`,
        html: asHtml(`New research submission received\n\n${text}`, "Review submission", href),
      };
    }

    case "submission_ack": {
      const href = `${base}/dashboard`;
      const text =
        `Thank you — we have received your submission.\n\n` +
        line("Title", p.title) +
        line("Type", p.submission_type) +
        line("Reference", p.submission_id) +
        line("Status", "Pending review") +
        `\nAn administrator will review it before it appears on the map. ` +
        `You can follow its status from your dashboard.`;
      return {
        subject: "Your DCI Research Submission Has Been Received",
        text: `${text}\n\nYour dashboard: ${href}`,
        html: asHtml(text, "Open your dashboard", href),
      };
    }

    case "submission_approved": {
      const href = `${base}/dashboard`;
      const text =
        `Your submission has been approved and is now on the map.\n\n` +
        line("Title", p.title) +
        line("Reference", p.submission_id) +
        line("Reviewed", p.reviewed_at);
      return {
        subject: "Your DCI Research Submission Has Been Approved",
        text: `${text}\n\nYour dashboard: ${href}`,
        html: asHtml(text, "Open your dashboard", href),
      };
    }

    case "submission_denied": {
      const href = `${base}/dashboard`;
      const text =
        `Your submission was not accepted for the map.\n\n` +
        line("Title", p.title) +
        line("Reference", p.submission_id) +
        line("Reviewed", p.reviewed_at) +
        `\nThis is usually a question of scope or sourcing rather than a ` +
        `judgement on the work. You are welcome to submit again with ` +
        `additional references.`;
      return {
        subject: "An update on your DCI Research Submission",
        text: `${text}\n\nYour dashboard: ${href}`,
        html: asHtml(text, "Open your dashboard", href),
      };
    }

    default:
      console.error(`[notifications] No template for event_type=${row.event_type}`);
      return null;
  }
}

async function recordAttempt(
  outboxId: string, succeeded: boolean, providerId: string | null, error: string | null,
): Promise<void> {
  const { error: insertError } = await supabaseAdmin()
    .from("notification_delivery_attempts")
    .insert({
      outbox_id: outboxId,
      succeeded,
      provider_message_id: providerId,
      error: error ? error.slice(0, 2000) : null,
    });
  if (insertError) console.error("[notifications] Could not record attempt:", insertError);
}

async function markFailed(row: OutboxRow, message: string): Promise<void> {
  const attempts = row.attempts + 1;
  const exhausted = attempts >= MAX_ATTEMPTS;
  const waitMinutes = BACKOFF_MINUTES[Math.min(attempts, BACKOFF_MINUTES.length) - 1];
  await supabaseAdmin()
    .from("notification_outbox")
    .update({
      status: exhausted ? "abandoned" : "failed",
      last_error: message.slice(0, 2000),
      next_attempt_at: new Date(Date.now() + waitMinutes * 60_000).toISOString(),
    })
    .eq("id", row.id);
  await recordAttempt(row.id, false, null, message);
}

export interface DrainResult {
  claimed: number;
  sent: number;
  failed: number;
  note?: string;
}

export async function drainOutbox(limit = DEFAULT_BATCH): Promise<DrainResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM?.trim();

  // Missing credentials are not an error: the rows stay pending and go out once
  // the key is configured.
  if (!apiKey || !from) {
    return { claimed: 0, sent: 0, failed: 0, note: "RESEND_API_KEY or RESEND_FROM not set; nothing sent" };
  }

  const { data: due, error } = await supabaseAdmin()
    .from("notification_outbox")
    .select("id, event_type, event_key, recipient_kind, recipient_email, payload, attempts, status")
    .in("status", ["pending", "failed"])
    .lte("next_attempt_at", new Date().toISOString())
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error) {
    console.error("[notifications] Could not read the outbox:", error);
    return { claimed: 0, sent: 0, failed: 0, note: "outbox read failed" };
  }
  if (!due?.length) return { claimed: 0, sent: 0, failed: 0 };

  const resend = new Resend(apiKey);
  let admins: string[] | null = null;
  const result: DrainResult = { claimed: 0, sent: 0, failed: 0 };

  for (const raw of due as OutboxRow[]) {
    // Compare-and-swap. If another worker already moved this row off
    // pending/failed, the update matches nothing and the row is left alone.
    const { data: claimed, error: claimError } = await supabaseAdmin()
      .from("notification_outbox")
      .update({ status: "sending" })
      .eq("id", raw.id)
      .in("status", ["pending", "failed"])
      .select("id");

    if (claimError) {
      console.error("[notifications] Claim failed:", claimError);
      continue;
    }
    if (!claimed?.length) continue;   // someone else has it
    result.claimed++;

    const rendered = render(raw);
    if (!rendered) {
      await markFailed(raw, `No template for event_type=${raw.event_type}`);
      result.failed++;
      continue;
    }

    let to: string[];
    if (raw.recipient_kind === "admins") {
      if (admins === null) admins = await adminRecipients();
      to = admins;
    } else {
      to = raw.recipient_email ? [raw.recipient_email] : [];
    }

    if (!to.length) {
      await markFailed(raw, raw.recipient_kind === "admins"
        ? "No active administrator has an email address on their profile"
        : "No recipient address on the outbox row");
      result.failed++;
      continue;
    }

    try {
      const { data, error: sendError } = await resend.emails.send({
        from,
        to,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });

      if (sendError) {
        await markFailed(raw, sendError.message ?? JSON.stringify(sendError));
        result.failed++;
        continue;
      }

      await supabaseAdmin()
        .from("notification_outbox")
        .update({ status: "sent", sent_at: new Date().toISOString(), last_error: null })
        .eq("id", raw.id);
      await recordAttempt(raw.id, true, data?.id ?? null, null);
      result.sent++;
    } catch (err: any) {
      await markFailed(raw, err?.message ?? String(err));
      result.failed++;
    }
  }

  return result;
}

/** Fire-and-forget, so the submission response does not wait on Resend. */
export function drainInBackground(reason: string): void {
  drainOutbox().then(
    r => {
      if (r.claimed) console.log(`[notifications] drain (${reason}):`, JSON.stringify(r));
    },
    err => console.error(`[notifications] background drain (${reason}) threw:`, err),
  );
}

export function registerNotificationRoutes(app: Express): void {
  // Administrators can force a drain and see the counts.
  app.post("/api/notifications/drain", requireAdmin, async (_req: Request, res: Response) => {
    try {
      const result = await drainOutbox();
      return res.json({ ok: true, ...result });
    } catch (err: any) {
      console.error("[notifications] Manual drain failed:", err);
      return res.status(500).json({ ok: false, error: "Drain failed. See server logs." });
    }
  });

  // The notification centre's data. Served from here because
  // notification_outbox is service_role only: the payloads carry contributor
  // email addresses. requireAdmin is the gate.
  app.get("/api/notifications", requireAdmin, async (req: Request, res: Response) => {
    const filter = typeof req.query.filter === "string" ? req.query.filter : "all";
    const limit = Math.min(Number(req.query.limit) || 50, 200);

    try {
      let q = supabaseAdmin()
        .from("notification_outbox")
        .select("id, event_type, recipient_kind, recipient_email, payload, status, attempts, last_error, created_at, sent_at, read_at, next_attempt_at")
        .order("created_at", { ascending: false })
        .limit(limit);

      if (filter === "registrations") q = q.eq("event_type", "account_verified");
      else if (filter === "submissions") q = q.in("event_type", ["submission_created", "submission_approved", "submission_denied"]);
      else if (filter === "failures") q = q.in("status", ["failed", "abandoned"]);
      else if (filter === "unread") q = q.is("read_at", null);

      const { data, error } = await q;
      if (error) throw error;

      /* Counts are computed over the whole table, not the page, or the
         tiles would describe the current filter rather than the backlog. */
      const { data: all, error: countError } = await supabaseAdmin()
        .from("notification_outbox")
        .select("status, read_at, event_type");
      if (countError) throw countError;

      const rows = all ?? [];
      return res.json({
        ok: true,
        items: data ?? [],
        counts: {
          unread: rows.filter(r => !r.read_at).length,
          pending: rows.filter(r => r.status === "pending").length,
          sent: rows.filter(r => r.status === "sent").length,
          failed: rows.filter(r => r.status === "failed" || r.status === "abandoned").length,
        },
      });
    } catch (err: any) {
      console.error("[notifications] List failed:", err);
      return res.status(500).json({ ok: false, error: "Could not load notifications." });
    }
  });

  app.post("/api/notifications/read", requireAdmin, async (req: Request, res: Response) => {
    const ids: unknown = (req.body ?? {}).ids;
    try {
      let q = supabaseAdmin()
        .from("notification_outbox")
        .update({ read_at: new Date().toISOString() })
        .is("read_at", null);
      // No ids means "mark everything read", which is the toolbar action.
      if (Array.isArray(ids) && ids.length) q = q.in("id", ids as string[]);
      const { error } = await q;
      if (error) throw error;
      return res.json({ ok: true });
    } catch (err: any) {
      console.error("[notifications] Mark read failed:", err);
      return res.status(500).json({ ok: false, error: "Could not update." });
    }
  });

  // Retry now: clear the backoff and let the next drain pick it up. `attempts`
  // is not reset, so the row keeps its delivery history.
  app.post("/api/notifications/retry", requireAdmin, async (req: Request, res: Response) => {
    const id = (req.body ?? {}).id;
    if (typeof id !== "string" || !id) return res.status(400).json({ ok: false, error: "No id." });
    try {
      const { error } = await supabaseAdmin()
        .from("notification_outbox")
        .update({ status: "pending", next_attempt_at: new Date().toISOString(), last_error: null })
        .eq("id", id)
        .in("status", ["failed", "abandoned"]);
      if (error) throw error;
      const result = await drainOutbox();
      return res.json({ ok: true, ...result });
    } catch (err: any) {
      console.error("[notifications] Retry failed:", err);
      return res.status(500).json({ ok: false, error: "Retry failed." });
    }
  });

  // Drains on sign-in.
  //
  // account_verified, submission_approved and submission_denied are written by
  // actions that go to Supabase directly and never touch this server, so
  // nothing else would send them. Vercel's Hobby plan caps cron at once a day,
  // and a sign-in reliably follows both cases.
  //
  // Any valid session will do: this only asks the server to flush its own
  // queue. It is gated because an open endpoint that causes mail to be sent
  // could burn the free quota.
  app.post("/api/notifications/tick", async (req: Request, res: Response) => {
    const header = req.headers["authorization"];
    const token = typeof header === "string" && header.startsWith("Bearer ")
      ? header.slice(7).trim()
      : null;
    if (!token) return res.status(401).json({ ok: false });

    try {
      const { data, error } = await supabaseAdmin().auth.getUser(token);
      if (error || !data?.user) return res.status(401).json({ ok: false });
    } catch {
      return res.status(401).json({ ok: false });
    }

    // Not awaited, and no counts returned: the caller is a page load. Failures
    // land in the server log and in notification_outbox.last_error.
    drainInBackground("sign-in");
    return res.status(202).json({ ok: true });
  });

  // For a scheduler. Protected by a shared secret, because a cron has no user.
  // Without CRON_SECRET the route refuses outright.
  app.post("/api/notifications/drain-cron", async (req: Request, res: Response) => {
    const secret = process.env.CRON_SECRET?.trim();
    if (!secret) return res.status(404).json({ ok: false, error: "Not enabled." });

    const header = req.headers["authorization"];
    const provided = typeof header === "string" && header.startsWith("Bearer ")
      ? header.slice(7).trim()
      : null;
    if (provided !== secret) return res.status(401).json({ ok: false, error: "Unauthorized." });

    try {
      const result = await drainOutbox();
      return res.json({ ok: true, ...result });
    } catch (err: any) {
      console.error("[notifications] Cron drain failed:", err);
      return res.status(500).json({ ok: false, error: "Drain failed." });
    }
  });
}
