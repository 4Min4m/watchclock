import { createFileRoute } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/settings")({
  ssr: false,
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
      <PageHeader eyebrow="Account" title="Settings" subtitle="Manage your profile and preferences." />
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
            </div>
            <div className="flex justify-end">
              <Button onClick={save} disabled={saving}>
                {saving ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-destructive/30 bg-card p-6">
          <h2 className="mb-2 text-base font-semibold">Sign out</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            You can sign back in anytime with your email.
          </p>
          <Button variant="destructive" onClick={() => signOut()}>
            Sign out
          </Button>
        </section>
      </motion.div>
    </div>
  );
}
