import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, ChevronRight, Download, Loader2, Shield, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/lib/auth";
import { useIsAdmin } from "@/lib/admin";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";
import { seo } from "@/lib/seo";
import { analyticsAvailable, denyAnalytics, grantAnalytics, track } from "@/lib/analytics";
import { getConsent } from "@/lib/consent";
import { ReportProblem } from "@/components/moderation/ReportProblem";
import { TmdbAttribution } from "@/components/brand/TmdbAttribution";

export const Route = createFileRoute("/_app/settings")({
  ssr: false,
  head: () => ({ 
    meta: seo({ title: "Settings", noindex: true }) 
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const { user, signOut } = useAuth();
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [saving, setSaving] = useState(false);
  // Saving before the current values are in would overwrite them with blanks.
  const [loaded, setLoaded] = useState(false);
  const isOAuthOnly = user?.app_metadata?.provider !== "email";

  useEffect(() => {
    if (!user) return;
    supabase
      .from("profiles")
      .select("display_name, username")
      .eq("id", user.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) toast.error("Couldn't load your profile. Refresh the page to try again.");
        if (data) {
          setLoaded(true);
          setDisplayName(data.display_name ?? "");
          setUsername(data.username ?? "");
        }
      });
  }, [user]);

  async function save() {
    if (!user) return;
    setSaving(true);
    // NOTE: .update, not .upsert — profiles has an UPDATE policy but no
    // INSERT policy (rows are created by the signup trigger), so upsert's
    // insert path would be rejected by RLS.
    const { error } = await supabase
      .from("profiles")
      .update({ display_name: displayName, username: username || null })
      .eq("id", user.id);
    setSaving(false);
    if (error) toast.error(error.message);
    else toast.success("Profile updated");
  }

  return (
    <div className="mx-auto max-w-2xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Account"
        title="Settings"
        subtitle="Manage your profile and preferences."
      />
      <AdminLink />
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="space-y-6"
      >
        <section className="rounded-2xl border border-border bg-card p-6">
          <h2 className="mb-4 text-base font-semibold">Profile</h2>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input id="email" value={user?.email ?? ""} disabled />
            </div>
            <div className="space-y-2">
              <Label htmlFor="name">Display name</Label>
              <Input
                id="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="How you appear on WatchClock"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="username">Username</Label>
              <Input
                id="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. cinephile42"
              />
              {/* The DB enforces ^[a-z0-9_]{3,20}$ — surface it up front so the
                  user doesn't hit a raw constraint error on save. */}
              <p className="text-[11px] text-muted-foreground">
                3–20 characters. Lowercase letters, numbers, and underscores only.
              </p>
            </div>
            <div className="flex justify-end">
              <Button onClick={save} disabled={saving || !loaded}>
                {saving ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-card p-6">
          <h2 className="mb-2 text-base font-semibold">Sign out</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            You can sign back in anytime with your email.
          </p>
          <Button variant="outline" onClick={() => signOut()}>
            Sign out
          </Button>
        </section>
        <ChangePassword isOAuthOnly={isOAuthOnly} />
        {/* Premiere emails: hidden until email sending exists (notify-premieres needs a cron job,
            NOTIFY_PREMIERES_SECRET and Resend with a verified domain — parked with audit H5).
            Re-enable by restoring <NotificationSettings />. */}
        <AnalyticsSetting />
        <BlockedUsers />
        <section className="rounded-2xl border border-border bg-card p-6">
          <h2 className="mb-2 text-base font-semibold">Report a problem</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            Something broken, missing or confusing? Tell us and we'll look at it.
          </p>
          <ReportProblem>
            <Button variant="outline">Write a message</Button>
          </ReportProblem>
        </section>
        <DownloadMyData />
        <DangerZone />
        <section className="rounded-2xl border border-border bg-card p-6">
          <h2 className="mb-3 text-base font-semibold">Data sources</h2>
          <TmdbAttribution />
        </section>
      </motion.div>
    </div>
  );
}
function ChangePassword({ isOAuthOnly }: { isOAuthOnly: boolean }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);

  const tooShort = next.length > 0 && next.length < 8;
  const mismatch = confirm.length > 0 && next !== confirm;
  const canSave = next.length >= 8 && next === confirm && !saving;

  // Google users have no password to change — updateUser({password}) would
  // SET one, which is confusing UX ("change" implies one exists). Show a
  // clear message instead of a form that asks for a current password they
  // never had.
  if (isOAuthOnly) {
    return (
      <section className="rounded-2xl border border-border bg-card p-6">
        <h2 className="mb-2 text-base font-semibold">Password</h2>
        <p className="text-sm text-muted-foreground">
          You signed in with Google, so there's no password to manage here.
          Your account security is handled through your Google account.
        </p>
      </section>
    );
  }

  async function updatePassword() {
    if (!canSave) return;
    setSaving(true);
    // Supabase's updateUser does NOT verify the current password — the session
    // token is the authorization. We re-auth with the current password first
    // so a walk-up attacker with an unlocked session can't silently change it.
    const { data: { user } } = await supabase.auth.getUser();
    if (user?.email) {
      const { error: reauthError } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: current,
      });
      if (reauthError) {
        setSaving(false);
        toast.error("Current password is incorrect");
        return;
      }
    }

    const { error } = await supabase.auth.updateUser({ password: next });
    setSaving(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setCurrent("");
    setNext("");
    setConfirm("");
    toast.success("Password updated");
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-6">
      <h2 className="mb-4 text-base font-semibold">Change password</h2>
      <div className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="current-pw">Current password</Label>
          <Input
            id="current-pw"
            type="password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoComplete="current-password"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="new-pw">New password</Label>
          <Input
            id="new-pw"
            type="password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            autoComplete="new-password"
          />
          {tooShort && (
            <p className="text-[11px] text-destructive">At least 8 characters.</p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="confirm-pw">Confirm new password</Label>
          <Input
            id="confirm-pw"
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
          />
          {mismatch && (
            <p className="text-[11px] text-destructive">Passwords don't match.</p>
          )}
        </div>
        <div className="flex justify-end">
          <Button onClick={updatePassword} disabled={!canSave}>
            {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            Update password
          </Button>
        </div>
      </div>
    </section>
  );
}
/**
 * Premiere email notifications — a single opt-in flag on profiles, read and
 * flipped by the notify-premieres Edge Function's daily cron. Saves
 * immediately on toggle (no separate "Save" button) — a boolean preference
 * doesn't need a confirmation step the way the profile text fields do.
 */
function NotificationSettings() {
  const { user } = useAuth();
  const [notifyPremieres, setNotifyPremieres] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user) return;
    supabase
      .from("profiles")
      .select("notify_premieres")
      .eq("id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        setNotifyPremieres(!!data?.notify_premieres);
        setLoaded(true);
      });
  }, [user]);

  async function toggle(checked: boolean) {
    if (!user) return;
    setNotifyPremieres(checked); // optimistic — a settings toggle should feel instant
    setSaving(true);
    const { error } = await supabase
      .from("profiles")
      .update({ notify_premieres: checked })
      .eq("id", user.id);
    setSaving(false);
    if (error) {
      setNotifyPremieres(!checked); // revert on failure
      toast.error(error.message);
    }
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-6">
      <h2 className="mb-4 text-base font-semibold">Notifications</h2>
      <div className="flex items-center justify-between gap-4">
        <div>
          <Label htmlFor="notify-premieres">Premiere emails</Label>
          <p className="mt-1 text-sm text-muted-foreground">
            A short email whenever a show on your watchlist has a new
            episode airing tomorrow.
          </p>
        </div>
        <Switch
          id="notify-premieres"
          checked={notifyPremieres}
          disabled={!loaded || saving}
          onCheckedChange={toggle}
        />
      </div>
    </section>
  );
}

/** People you've blocked (audit M6), with unblock. */
function BlockedUsers() {
  const { user } = useAuth();
  const [rows, setRows] = useState<Array<{ id: string; username: string | null }> | null>(null);

  useEffect(() => {
    if (!user) return;
    supabase
      .from("user_blocks")
      .select("blocked_id, profiles!user_blocks_blocked_id_fkey(username)")
      .eq("blocker_id", user.id)
      .order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (error) { toast.error(error.message); return; }
        setRows((data ?? []).map((r) => ({
          id: r.blocked_id as string,
          username: (r.profiles as unknown as { username: string | null } | null)?.username ?? null,
        })));
      });
  }, [user]);

  async function unblock(id: string) {
    const { error } = await supabase.from("user_blocks").delete().eq("blocker_id", user!.id).eq("blocked_id", id);
    if (error) { toast.error(error.message); return; }
    setRows((r) => (r ?? []).filter((x) => x.id !== id));
    toast.success("Unblocked");
  }

  if (!rows || rows.length === 0) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-6">
      <h2 className="mb-4 text-base font-semibold">Blocked users</h2>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between text-sm">
            <span>@{r.username ?? "unknown"}</span>
            <Button variant="outline" size="sm" onClick={() => unblock(r.id)}>Unblock</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Opt-in analytics (audit H7): the same choice as the consent banner, changeable anytime. */
function AnalyticsSetting() {
  const [on, setOn] = useState(() => getConsent() === "granted");
  if (!analyticsAvailable()) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-6">
      <h2 className="mb-4 text-base font-semibold">Privacy</h2>
      <div className="flex items-center justify-between gap-4">
        <div>
          <Label htmlFor="analytics-consent">Anonymous usage analytics</Label>
          <p className="mt-1 text-sm text-muted-foreground">
            Helps us see which features are used. Off unless you turn it on.
          </p>
        </div>
        <Switch
          id="analytics-consent"
          checked={on}
          onCheckedChange={(v) => {
            if (v) grantAnalytics();
            else denyAnalytics();
            setOn(v);
          }}
        />
      </div>
    </section>
  );
}

/**
 * GDPR access / portability: everything WatchClock holds about you as one JSON file, built in the
 * browser from export_my_data() (supabase/sql/2026-12-01_export_my_data.sql) plus the email of
 * the signed-in session. Nothing is stored server-side.
 */
function DownloadMyData() {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("export_my_data");
      if (error) throw error;
      const doc = { ...(data as Record<string, unknown>), email: user?.email ?? null };
      const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `watchclock-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error((e as Error).message || "Export failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-6">
      <h2 className="mb-2 text-base font-semibold">Your data</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Download everything WatchClock holds about you — profile, watch history, library, ratings,
        comments and follows — as a JSON file.
      </p>
      <Button variant="outline" onClick={download} disabled={busy}>
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
        Download my data
      </Button>
    </section>
  );
}

/**
 * Account deletion. The actual delete runs in the `delete-account` Edge
 * Function, because removing an auth.users row requires the SERVICE ROLE key —
 * which must never reach the browser. The function derives the target user
 * from the caller's JWT, so it can only ever delete the person calling it.
 */
function DangerZone() {
  const { user } = useAuth();
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [deleting, setDeleting] = useState(false);

  // Typing the full email is the gate. A one-click "are you sure?" is too easy
  // to blow through for something irreversible.
  const canDelete =
    typed.trim().toLowerCase() === (user?.email ?? "").trim().toLowerCase();

  async function deleteAccount() {
    if (!canDelete) return;
    setDeleting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/delete-account`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session?.access_token ?? ""}`,
            "Content-Type": "application/json",
          },
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Failed to delete account");

      track("account_deleted", {}, { now: true });
      toast.success("Your account has been deleted");
      // signOut fires SIGNED_OUT → the listener in auth.tsx hard-redirects to
      // "/" and flushes the React Query cache.
      await supabase.auth.signOut();
    } catch (err) {
      toast.error((err as Error).message);
      setDeleting(false);
    }
  }

  return (
    <section className="rounded-2xl border border-destructive/40 bg-destructive/[0.03] p-6">
      <div className="flex items-center gap-2 text-destructive">
        <AlertTriangle className="h-4 w-4" />
        <span className="text-xs font-semibold uppercase tracking-widest">
          Danger zone
        </span>
      </div>

      <h2 className="mt-3 text-base font-semibold">Delete your account</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Permanently removes your profile, watch history, watchlist, favorites,
        ratings, comments, and follows. This cannot be undone.
      </p>

      {!confirming ? (
        <Button
          variant="outline"
          className="mt-5 border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => setConfirming(true)}
        >
          <Trash2 className="mr-1.5 h-4 w-4" />
          Delete account
        </Button>
      ) : (
        <div className="mt-5 space-y-3">
          <Label htmlFor="confirm-email" className="text-xs text-muted-foreground">
            Type <span className="font-mono text-foreground">{user?.email}</span> to confirm:
          </Label>
          <Input
            id="confirm-email"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={user?.email ?? ""}
            autoComplete="off"
            className="bg-background/60"
          />
          <div className="flex gap-2">
            <Button
              variant="destructive"
              disabled={!canDelete || deleting}
              onClick={deleteAccount}
            >
              {deleting ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-1.5 h-4 w-4" />
              )}
              Permanently delete
            </Button>
            <Button
              variant="ghost"
              disabled={deleting}
              onClick={() => {
                setConfirming(false);
                setTyped("");
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
/** Admins only: the way into /admin on phones, where the sidebar's Admin link isn't shown. */
function AdminLink() {
  const { isAdmin } = useIsAdmin();
  if (!isAdmin) return null;
  return (
    <Link
      to="/admin"
      className="mb-6 flex items-center gap-3 rounded-2xl border border-primary/40 bg-primary/[0.04] p-4 text-sm transition-colors hover:border-primary"
    >
      <Shield className="h-4 w-4 text-primary" />
      <span className="font-medium">Admin</span>
      <span className="text-muted-foreground">Dashboard, announcements, moderation</span>
      <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground" />
    </Link>
  );
}
