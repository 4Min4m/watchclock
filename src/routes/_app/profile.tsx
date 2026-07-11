import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Check, Loader2, Mail, Pencil, User, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AVATAR_PRESETS, presetDataUri, resolveAvatar } from "@/lib/avatars";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/profile")({
  ssr: false,
  component: ProfilePage,
});

interface ProfileRow {
  id: string;
  display_name: string | null;
  username: string | null;
  bio: string | null;
  avatar_url: string | null;
}

const BIO_MAX = 150;
const NAME_MAX = 50;

function useProfile(userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["profile", userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, display_name, username, bio, avatar_url")
        .eq("id", userId!)
        .maybeSingle();
      if (error) throw error;
      return data as ProfileRow | null;
    },
  });
}

function ProfilePage() {
  const { user } = useAuth();
  const profile = useProfile(user?.id);
  const [editing, setEditing] = useState(false);

  const p = profile.data;
  const displayName = p?.display_name?.trim() || user?.email?.split("@")[0] || "You";
  const avatarSrc = resolveAvatar(p?.avatar_url);
  const initials = displayName.slice(0, 2).toUpperCase();

  return (
    <div className="mx-auto max-w-3xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Account"
        title="Your profile"
        subtitle="How you appear across Watch'Clock."
      />

      {/* Cinematic profile card */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="relative overflow-hidden rounded-3xl border border-border bg-card shadow-[var(--shadow-card)]"
      >
        {/* Amber wash header */}
        <div className="relative h-32 md:h-40">
          <div
            className="absolute inset-0"
            style={{ background: "var(--gradient-radial-amber)" }}
          />
          <div className="absolute inset-0 bg-gradient-to-b from-transparent to-card" />
        </div>

        <div className="px-6 pb-8 md:px-10">
          <div className="-mt-14 flex flex-wrap items-end gap-5">
            <div className="relative">
              {avatarSrc ? (
                <img
                  src={avatarSrc}
                  alt={displayName}
                  className="h-28 w-28 rounded-3xl border-4 border-card object-cover shadow-lg"
                />
              ) : (
                <div className="grid h-28 w-28 place-items-center rounded-3xl border-4 border-card bg-gradient-to-br from-primary to-primary/50 text-3xl font-bold text-primary-foreground shadow-lg">
                  {initials}
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1 pb-1">
              <h2 className="truncate text-2xl font-semibold tracking-tight">
                {displayName}
              </h2>
              {p?.username && (
                <div className="text-sm text-muted-foreground">@{p.username}</div>
              )}
            </div>
            <Button
              variant="outline"
              onClick={() => setEditing(true)}
              className="mb-1"
            >
              <Pencil className="mr-1.5 h-4 w-4" />
              Edit profile
            </Button>
          </div>

          <div className="mt-6 space-y-4">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-widest text-muted-foreground">
                Bio
              </div>
              <p className="mt-1 text-sm leading-relaxed text-foreground/85">
                {p?.bio?.trim() || (
                  <span className="italic text-muted-foreground">
                    No bio yet — add one to tell people what you love watching.
                  </span>
                )}
              </p>
            </div>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Mail className="h-4 w-4 shrink-0" />
              <span className="truncate">{user?.email}</span>
            </div>
          </div>
        </div>
      </motion.div>

      <AnimatePresence>
        {editing && (
          <EditProfileModal
            profile={p}
            userId={user!.id}
            onClose={() => setEditing(false)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function EditProfileModal({
  profile,
  userId,
  onClose,
}: {
  profile: ProfileRow | null | undefined;
  userId: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [displayName, setDisplayName] = useState(profile?.display_name ?? "");
  const [bio, setBio] = useState(profile?.bio ?? "");
  const [avatarKey, setAvatarKey] = useState<string | null>(
    profile?.avatar_url?.startsWith("preset:")
      ? profile.avatar_url.slice(7)
      : null,
  );

  // Close on Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const nameError =
    displayName.trim().length === 0
      ? "Display name can't be empty"
      : displayName.length > NAME_MAX
      ? `Max ${NAME_MAX} characters`
      : null;
  const bioError = bio.length > BIO_MAX ? `Max ${BIO_MAX} characters` : null;
  const canSave = !nameError && !bioError;

  const save = useMutation({
    mutationFn: async () => {
      // NOTE: .update, not .upsert — profiles rows are created by the signup
      // trigger and there's no INSERT policy, so upsert's insert path is
      // rejected by RLS. The row always exists here.
      const { error } = await supabase
        .from("profiles")
        .update({
          display_name: displayName.trim(),
          bio: bio.trim() || null,
          avatar_url: avatarKey ? `preset:${avatarKey}` : null,
        })
        .eq("id", userId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Profile updated");
      // Refresh every surface that shows profile data: this page, the
      // dashboard greeting, and the sidebar user card.
      qc.invalidateQueries({ queryKey: ["profile"] });
      onClose();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 grid place-items-center p-4"
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={() => onClose()}
      />

      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        transition={{ type: "spring", damping: 26, stiffness: 300 }}
        className="relative z-10 w-full max-w-lg overflow-hidden rounded-3xl border border-border bg-card shadow-[var(--shadow-glow)]"
      >
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div className="flex items-center gap-2">
            <User className="h-4 w-4 text-primary" />
            <span className="text-sm font-semibold uppercase tracking-widest text-primary">
              Edit profile
            </span>
          </div>
          <button
            type="button"
            onClick={() => onClose()}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-y-auto px-6 py-6">
          {/* Avatar picker */}
          <div className="mb-6">
            <Label className="mb-3 block">Choose an avatar</Label>
            <div className="grid grid-cols-5 gap-3">
              {AVATAR_PRESETS.map((preset) => {
                const selected = avatarKey === preset.key;
                return (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => setAvatarKey(selected ? null : preset.key)}
                    className={`group relative aspect-square overflow-hidden rounded-2xl border-2 transition-all ${
                      selected
                        ? "border-primary shadow-[var(--shadow-glow)]"
                        : "border-transparent hover:border-primary/40"
                    }`}
                    aria-pressed={selected}
                    aria-label={preset.label}
                    title={preset.label}
                  >
                    <img
                      src={presetDataUri(preset)}
                      alt={preset.label}
                      className="h-full w-full object-cover"
                    />
                    {selected && (
                      <div className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-primary text-primary-foreground">
                        <Check className="h-3 w-3" />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Tap a tile to select, tap again to clear.
            </p>
          </div>

          {/* Display name */}
          <div className="mb-4 space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="displayName">Display name</Label>
              <span
                className={`text-[11px] ${
                  displayName.length > NAME_MAX
                    ? "text-destructive"
                    : "text-muted-foreground"
                }`}
              >
                {displayName.length}/{NAME_MAX}
              </span>
            </div>
            <Input
              id="displayName"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="How you appear on Watch'Clock"
              className="bg-background/50"
            />
            {nameError && (
              <p className="text-[11px] text-destructive">{nameError}</p>
            )}
          </div>

          {/* Bio */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="bio">Bio</Label>
              <span
                className={`text-[11px] ${
                  bio.length > BIO_MAX ? "text-destructive" : "text-muted-foreground"
                }`}
              >
                {bio.length}/{BIO_MAX}
              </span>
            </div>
            <Textarea
              id="bio"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="A line about what you love watching…"
              maxLength={BIO_MAX + 20 /* soft cap; error shows past 150 */}
              className="min-h-[90px] resize-none bg-background/50"
            />
            {bioError && <p className="text-[11px] text-destructive">{bioError}</p>}
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
          <Button variant="ghost" onClick={() => onClose()}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} disabled={!canSave || save.isPending}>
            {save.isPending ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Check className="mr-1.5 h-4 w-4" />
            )}
            Save changes
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}