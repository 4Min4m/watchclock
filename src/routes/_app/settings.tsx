import { createFileRoute } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, Loader2, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";
import { seo } from "@/lib/seo";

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

  useEffect(() => {
    if (!user) return;
    supabase
      .from("profiles")
      .select("display_name, username")
      .eq("id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (data) {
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
                placeholder="How you appear on Watch'Clock"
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
              <Button onClick={save} disabled={saving}>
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

        <DangerZone />
      </motion.div>
    </div>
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