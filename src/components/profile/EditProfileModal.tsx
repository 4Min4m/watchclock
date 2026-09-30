import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Check, Loader2, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AVATAR_PRESETS, presetDataUri } from "@/lib/avatars";
import type { ProfileRow } from "@/lib/types";
import { toast } from "sonner";

const BIO_MAX = 150;
const NAME_MAX = 50;

export function EditProfileModal({
  profile, userId, onClose,
}: { profile: ProfileRow; userId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [displayName, setDisplayName] = useState(profile.display_name ?? "");
  const [bio, setBio] = useState(profile.bio ?? "");
  const [avatarKey, setAvatarKey] = useState<string | null>(
    profile.avatar_url?.startsWith("preset:") ? profile.avatar_url.slice(7) : null,
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const nameError =
    displayName.trim().length === 0 ? "Display name can't be empty"
    : displayName.length > NAME_MAX ? `Max ${NAME_MAX} characters`
    : null;
  const bioError = bio.length > BIO_MAX ? `Max ${BIO_MAX} characters` : null;
  const canSave = !nameError && !bioError;

  const save = useMutation({
    mutationFn: async () => {
      // .update() NOT .upsert(): profiles rows are created by the signup
      // trigger and there is no INSERT policy, so upsert's insert path would
      // be rejected by RLS. The row always exists by the time we get here.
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
      // Shared key with the sidebar + dashboard greeting — all refresh at once.
      qc.invalidateQueries({ queryKey: ["profile"] });
      onClose();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 grid place-items-center p-4"
    >
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        transition={{ type: "spring", damping: 26, stiffness: 300 }}
        className="relative z-10 w-full max-w-lg overflow-hidden rounded-3xl border border-border bg-card"
      >
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <span className="text-sm font-semibold uppercase tracking-widest text-primary">
            Edit profile
          </span>
          <button
            type="button" onClick={onClose}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-y-auto px-6 py-6">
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
                    className={`relative aspect-square overflow-hidden rounded-2xl border-2 transition-all ${
                      selected
                        ? "border-primary"
                        : "border-transparent hover:border-primary/40"
                    }`}
                    aria-pressed={selected}
                    title={preset.label}
                  >
                    <img src={presetDataUri(preset)} alt={preset.label} className="h-full w-full object-cover" />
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
              Tap to select, tap again to clear.
            </p>
          </div>

          <div className="mb-4 space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="displayName">Display name</Label>
              <span className={`text-[11px] ${displayName.length > NAME_MAX ? "text-destructive" : "text-muted-foreground"}`}>
                {displayName.length}/{NAME_MAX}
              </span>
            </div>
            <Input
              id="displayName" value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="How you appear on Watch'Clock"
              className="bg-background/50"
            />
            {nameError && <p className="text-[11px] text-destructive">{nameError}</p>}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="bio">Bio</Label>
              <span className={`text-[11px] ${bio.length > BIO_MAX ? "text-destructive" : "text-muted-foreground"}`}>
                {bio.length}/{BIO_MAX}
              </span>
            </div>
            <Textarea
              id="bio" value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="A line about what you love watching…"
              className="min-h-[90px] resize-none bg-background/50"
            />
            {bioError && <p className="text-[11px] text-destructive">{bioError}</p>}
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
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
