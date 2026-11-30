import { createClient } from "npm:@supabase/supabase-js@2";

/**
 * Scheduled (pg_cron -> daily) — for every user who opted in
 * (profiles.notify_premieres = true), finds episodes airing TOMORROW from
 * shows on their watchlist with status 'watching' or 'plan_to_watch', and
 * emails a one-line-per-episode digest via Resend.
 *
 * "Tomorrow" (not a rolling N-day window) is deliberate: it keeps the dedup
 * story simple — each episode only ever falls in "tomorrow" once, so
 * premiere_notifications_sent only needs to prevent a double-send on a
 * retried/overlapping cron run, not a multi-day repeat window.
 *
 * AUTH: same shared-secret pattern as enrich-shows — deploy with
 * `--no-verify-jwt` and gate via NOTIFY_PREMIERES_SECRET, passed by pg_cron
 * in the `x-notify-secret` header. Refuses every call if the secret env var
 * isn't set.
 */

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const FROM_EMAIL = Deno.env.get("NOTIFY_FROM_EMAIL") || "Watch'Clock <notifications@watchclockapp.com>";
const APP_URL = Deno.env.get("PUBLIC_APP_URL") || "https://watchclockapp.vercel.app";

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface UpcomingRow {
  user_id: string;
  email: string;
  episode_id: number;
  show_name: string;
  season_number: number;
  episode_number: number;
  episode_name: string | null;
}

function buildDigestHtml(rows: UpcomingRow[]): string {
  const items = rows
    .map((r) => {
      const code = `S${String(r.season_number).padStart(2, "0")}·E${String(r.episode_number).padStart(2, "0")}`;
      return `<li style="margin-bottom:10px;">
        <strong>${escapeHtml(r.show_name)}</strong>
        <span style="color:#8a8a8a;"> — ${code}${r.episode_name ? " · " + escapeHtml(r.episode_name) : ""}</span>
      </li>`;
    })
    .join("\n");

  return `
    <div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#121212;color:#f2f2f2;border-radius:16px;">
      <div style="color:#d9a954;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;margin-bottom:8px;">Airing tomorrow</div>
      <h1 style="font-size:20px;margin:0 0 16px;">Your next episodes</h1>
      <ul style="list-style:none;padding:0;margin:0 0 24px;font-size:14px;">${items}</ul>
      <a href="${APP_URL}/calendar" style="display:inline-block;background:#d9a954;color:#121212;padding:10px 20px;border-radius:999px;text-decoration:none;font-weight:600;font-size:14px;">Open your calendar</a>
      <p style="margin-top:24px;font-size:12px;color:#8a8a8a;">
        You're getting this because premiere emails are on in your
        <a href="${APP_URL}/settings" style="color:#8a8a8a;">Watch'Clock settings</a>. Turn them off any time.
      </p>
    </div>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

async function sendEmail(to: string, rows: UpcomingRow[]): Promise<boolean> {
  if (!RESEND_API_KEY) return false;
  const subject =
    rows.length === 1
      ? `${rows[0].show_name} airs tomorrow`
      : `${rows.length} episodes airing tomorrow`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: FROM_EMAIL,
      to,
      subject,
      html: buildDigestHtml(rows),
    }),
  });
  if (!res.ok) {
    console.error(`Resend failed for ${to}: ${res.status} ${await res.text()}`);
    return false;
  }
  return true;
}

/** Constant-time string comparison, so response timing doesn't leak the secret. */
function secretMatches(provided: string | null, expected: string): boolean {
  const a = new TextEncoder().encode(provided ?? "");
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

Deno.serve(async (req) => {
  // Fails closed (2026-11-30): without NOTIFY_PREMIERES_SECRET nobody can call this —
  // it used to be open, letting anyone trigger premiere emails.
  const requiredSecret = Deno.env.get("NOTIFY_PREMIERES_SECRET");
  if (!requiredSecret) {
    return json({ error: "NOTIFY_PREMIERES_SECRET is not set; refusing all calls" }, 503);
  }
  if (!secretMatches(req.headers.get("x-notify-secret"), requiredSecret)) {
    return json({ error: "Forbidden: bad or missing x-notify-secret" }, 403);
  }

  if (!RESEND_API_KEY) {
    return json({ error: "RESEND_API_KEY is not set — nothing to do" }, 200);
  }

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  // Tomorrow in UTC. Air dates are bare calendar dates with no timezone
  // (same caveat as the calendar page's parseLocalDate) — UTC "tomorrow" is
  // an acceptable approximation for a once-a-day digest, not worth the
  // per-user-timezone complexity this feature doesn't need yet.
  const tomorrow = new Date();
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const tomorrowStr = tomorrow.toISOString().slice(0, 10);

  const { data: candidates, error } = await admin
    .from("watchlist_items")
    .select(
      `user_id,
       profiles!inner ( notify_premieres, id ),
       shows!inner (
         name,
         episodes!inner ( id, season_number, episode_number, name, air_date )
       )`,
    )
    .in("status", ["watching", "plan_to_watch"])
    .eq("profiles.notify_premieres", true)
    .eq("shows.episodes.air_date", tomorrowStr);

  if (error) return json({ error: error.message }, 500);

  // Flatten into (user_id, episode) rows — one watchlist_items row can carry
  // multiple matching episodes if a show somehow has two airing the same day.
  type Flat = UpcomingRow & { user_id: string };
  const flat: Flat[] = [];
  for (const row of (candidates ?? []) as any[]) {
    for (const ep of row.shows.episodes) {
      flat.push({
        user_id: row.user_id,
        email: "", // filled in below via auth admin lookup
        episode_id: ep.id,
        show_name: row.shows.name,
        season_number: ep.season_number,
        episode_number: ep.episode_number,
        episode_name: ep.name,
      });
    }
  }

  if (flat.length === 0) return json({ sent: 0, users: 0, message: "Nothing airing tomorrow" }, 200);

  // Drop anything already sent (belt-and-suspenders against a re-run).
  const { data: already } = await admin
    .from("premiere_notifications_sent")
    .select("user_id, episode_id")
    .in("episode_id", [...new Set(flat.map((f) => f.episode_id))]);
  const alreadySent = new Set((already ?? []).map((r) => `${r.user_id}:${r.episode_id}`));
  const fresh = flat.filter((f) => !alreadySent.has(`${f.user_id}:${f.episode_id}`));

  if (fresh.length === 0) return json({ sent: 0, users: 0, message: "Already notified for all of these" }, 200);

  // Group by user for a single digest email per person.
  const byUser = new Map<string, Flat[]>();
  for (const f of fresh) {
    if (!byUser.has(f.user_id)) byUser.set(f.user_id, []);
    byUser.get(f.user_id)!.push(f);
  }

  let sent = 0;
  const sentRows: { user_id: string; episode_id: number }[] = [];
  for (const [userId, episodes] of byUser) {
    const { data: userRes } = await admin.auth.admin.getUserById(userId);
    const email = userRes?.user?.email;
    if (!email) continue;

    const ok = await sendEmail(email, episodes.map((e) => ({ ...e, email })));
    if (ok) {
      sent++;
      for (const e of episodes) sentRows.push({ user_id: userId, episode_id: e.episode_id });
    }
  }

  if (sentRows.length > 0) {
    await admin.from("premiere_notifications_sent").upsert(sentRows, { onConflict: "user_id,episode_id" });
  }

  return json({ sent, users: byUser.size }, 200);
});
