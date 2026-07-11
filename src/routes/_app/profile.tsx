import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Check, Clock, Film, Loader2, Mail, Pencil, Trophy,
  UserMinus, UserPlus, Users, X,
} from "lucide-react";
import { z } from "zod";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/layout/PageHeader";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AVATAR_PRESETS, presetDataUri, resolveAvatar } from "@/lib/avatars";
import { showSlug } from "@/lib/types";
import type { UserStats, FavoriteShow } from "@/lib/types";
import { toast } from "sonner";

// Optional ?id=<uuid> selects whose profile to view; absent = your own.
const searchSchema = z.object({ id: z.string().uuid().optional() });

export const Route = createFileRoute("/_app/profile")({
  ssr: false,
  validateSearch: searchSchema,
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

function useProfileRow(userId?: string) {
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

function useUserStats(userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["user-stats", userId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_user_stats", { p_user_id: userId });
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as UserStats | null;
      return row ?? { total_episodes: 0, total_minutes: 0, completed_shows_count: 0, followers_count: 0, following_count: 0 };
    },
  });
}

function useFavorites(userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["favorites", userId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_user_favorites", { p_user_id: userId });
      if (error) throw error;
      return (data ?? []) as FavoriteShow[];
    },
  });
}

// Is the viewer already following this target?
function useIsFollowing(viewerId?: string, targetId?: string) {
  return useQuery({
    enabled: !!viewerId && !!targetId && viewerId !== targetId,
    queryKey: ["is-following", viewerId, targetId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("follows")
        .select("follower_id")
        .eq("follower_id", viewerId!)
        .eq("following_id", targetId!)
        .maybeSingle();
      if (error) throw error;
      return !!data;
    },
  });
}

function ProfilePage() {
  const { user } = useAuth();
  const { id: queryId } = Route.useSearch();
  const targetId = queryId ?? user?.id;
  const isSelf = !!targetId && targetId === user?.id;

  const profile = useProfileRow(targetId);
  const stats = useUserStats(targetId);
  const favorites = useFavorites(targetId);
  const [editing, setEditing] = useState(false);

  const p = profile.data;
  const displayName =
    p?.display_name?.trim() || (isSelf ? user?.email?.split("@")[0] : "User") || "User";
  const avatarSrc = resolveAvatar(p?.avatar_url);
  const initials = displayName.slice(0, 2).toUpperCase();

  if (profile.isLoading) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-14">
        <div className="h-64 animate-pulse rounded-3xl bg-muted" />
      </div>
    );
  }
  if (!p) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-24 text-center">
        <h1 className="text-2xl font-semibold">Profile not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This user doesn't exist or hasn't set up a profile.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow={isSelf ? "Account" : "Member"}
        title={isSelf ? "Your profile" : displayName}
        subtitle={isSelf ? "How you appear across Watch'Clock." : undefined}
      />

      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="relative overflow-hidden rounded-3xl border border-border bg-card shadow-[var(--shadow-card)]"
      >
        <div className="relative h-32 md:h-40">
          <div className="absolute inset-0" style={{ background: "var(--gradient-radial-amber)" }} />
          <div className="absolute inset-0 bg-gradient-to-b from-transparent to-card" />
        </div>

        <div className="px-6 pb-8 md:px-10">
          <div className="-mt-14 flex flex-wrap items-end gap-5">
            {avatarSrc ? (
              <img src={avatarSrc} alt={displayName}
                className="h-28 w-28 rounded-3xl border-4 border-card object-cover shadow-lg" />
            ) : (
              <div className="grid h-28 w-28 place-items-center rounded-3xl border-4 border-card bg-gradient-to-br from-primary to-primary/50 text-3xl font-bold text-primary-foreground shadow-lg">
                {initials}
              </div>
            )}
            <div className="min-w-0 flex-1 pb-1">
              <h2 className="truncate text-2xl font-semibold tracking-tight">{displayName}</h2>
              {p.username && <div className="text-sm text-muted-foreground">@{p.username}</div>}
              <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
                <span><span className="font-semibold text-foreground">{stats.data?.followers_count ?? 0}</span> followers</span>
                <span><span className="font-semibold text-foreground">{stats.data?.following_count ?? 0}</span> following</span>
              </div>
            </div>
            {isSelf ? (
              <Button variant="outline" onClick={() => setEditing(true)} className="mb-1">
                <Pencil className="mr-1.5 h-4 w-4" /> Edit profile
              </Button>
            ) : (
              <FollowButton viewerId={user?.id} targetId={p.id} className="mb-1" />
            )}
          </div>

          {/* Stats row */}
          <StatsRow stats={stats.data} loading={stats.isLoading} />

          <div className="mt-6 space-y-4">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-widest text-muted-foreground">Bio</div>
              <p className="mt-1 text-sm leading-relaxed text-foreground/85">
                {p.bio?.trim() || <span className="italic text-muted-foreground">
                  {isSelf ? "No bio yet — add one to tell people what you love watching." : "This member hasn't written a bio yet."}
                </span>}
              </p>
            </div>
            {isSelf && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Mail className="h-4 w-4 shrink-0" />
                <span className="truncate">{user?.email}</span>
              </div>
            )}
          </div>
        </div>
      </motion.div>

      {/* Favorites shelf */}
      <FavoritesShelf favorites={favorites.data ?? []} loading={favorites.isLoading} isSelf={isSelf} />

      <AnimatePresence>
        {editing && isSelf && (
          <EditProfileModal profile={p} userId={user!.id} onClose={() => setEditing(false)} />
        )}
      </AnimatePresence>
    </div>
  );
}

function StatsRow({ stats, loading }: { stats?: UserStats; loading: boolean }) {
  const minutes = stats?.total_minutes ?? 0;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const timeLabel = days > 0 ? `${days}d ${hours}h` : `${hours}h`;

  const items = [
    { icon: <Clock className="h-4 w-4" />, value: timeLabel, label: "Watched" },
    { icon: <Film className="h-4 w-4" />, value: (stats?.total_episodes ?? 0).toLocaleString(), label: "Episodes" },
    { icon: <Trophy className="h-4 w-4" />, value: (stats?.completed_shows_count ?? 0).toLocaleString(), label: "Completed" },
  ];

  return (
    <div className="mt-6 grid grid-cols-3 gap-3">
      {items.map((it, i) => (
        <motion.div
          key={it.label}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 + i * 0.05 }}
          className="rounded-2xl border border-border bg-background/40 p-4 text-center"
        >
          <div className="mx-auto mb-1.5 flex items-center justify-center text-primary">{it.icon}</div>
          <div className="text-lg font-semibold tracking-tight">
            {loading ? <span className="inline-block h-5 w-12 animate-pulse rounded bg-muted" /> : it.value}
          </div>
          <div className="text-[11px] uppercase tracking-widest text-muted-foreground">{it.label}</div>
        </motion.div>
      ))}
    </div>
  );
}

function FollowButton({ viewerId, targetId, className }: { viewerId?: string; targetId: string; className?: string }) {
  const qc = useQueryClient();
  const isFollowing = useIsFollowing(viewerId, targetId);

  const toggle = useMutation({
    mutationFn: async () => {
      if (!viewerId) throw new Error("Sign in to follow");
      if (isFollowing.data) {
        const { error } = await supabase.from("follows").delete()
          .eq("follower_id", viewerId).eq("following_id", targetId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("follows")
          .insert({ follower_id: viewerId, following_id: targetId });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["is-following", viewerId, targetId] });
      qc.invalidateQueries({ queryKey: ["user-stats", targetId] });
      qc.invalidateQueries({ queryKey: ["user-stats", viewerId] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const following = isFollowing.data;
  if (!viewerId) return null;

  return (
    <Button
      onClick={() => toggle.mutate()}
      disabled={toggle.isPending}
      variant={following ? "outline" : "default"}
      className={className}
    >
      {toggle.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
        : following ? <UserMinus className="mr-1.5 h-4 w-4" />
        : <UserPlus className="mr-1.5 h-4 w-4" />}
      {following ? "Unfollow" : "Follow"}
    </Button>
  );
}

function FavoritesShelf({ favorites, loading, isSelf }: { favorites: FavoriteShow[]; loading: boolean; isSelf: boolean }) {
  if (loading) {
    return (
      <div className="mt-8">
        <div className="mb-3 h-4 w-24 animate-pulse rounded bg-muted" />
        <div className="flex gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] w-28 shrink-0 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      </div>
    );
  }
  if (favorites.length === 0) {
    return isSelf ? (
      <div className="mt-8 rounded-2xl border border-dashed border-border/70 p-6 text-center text-sm text-muted-foreground">
        Pin up to 5 favorite shows from any show page to build your shelf.
      </div>
    ) : null;
  }
  return (
    <div className="mt-8">
      <div className="mb-3 flex items-center gap-2 text-primary">
        <Trophy className="h-4 w-4" />
        <span className="text-xs font-semibold uppercase tracking-[0.18em]">Favorites</span>
      </div>
      <div className="no-scrollbar -mx-6 flex snap-x gap-4 overflow-x-auto px-6 md:-mx-10 md:px-10">
        {favorites.map((f, i) => (
          <motion.div
            key={f.show_id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
            className="w-28 shrink-0 snap-start"
          >
            <Link to="/shows/$slug" params={{ slug: showSlug({ id: f.show_id, name: f.show_name }) }}
              className="block overflow-hidden rounded-xl border border-border bg-card transition-all hover:border-primary/40">
              <PosterImage path={f.poster_path} alt={f.show_name} className="aspect-[2/3] w-full" />
              <div className="truncate p-2 text-[11px] font-medium">{f.show_name}</div>
            </Link>
          </motion.div>
        ))}
      </div>
    </div>
  );
}

function EditProfileModal({ profile, userId, onClose }:
  { profile: ProfileRow; userId: string; onClose: () => void }) {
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

  const nameError = displayName.trim().length === 0 ? "Display name can't be empty"
    : displayName.length > NAME_MAX ? `Max ${NAME_MAX} characters` : null;
  const bioError = bio.length > BIO_MAX ? `Max ${BIO_MAX} characters` : null;
  const canSave = !nameError && !bioError;

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("profiles").update({
        display_name: displayName.trim(),
        bio: bio.trim() || null,
        avatar_url: avatarKey ? `preset:${avatarKey}` : null,
      }).eq("id", userId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Profile updated");
      qc.invalidateQueries({ queryKey: ["profile"] });
      onClose();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 grid place-items-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => onClose()} />
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }} transition={{ type: "spring", damping: 26, stiffness: 300 }}
        className="relative z-10 w-full max-w-lg overflow-hidden rounded-3xl border border-border bg-card shadow-[var(--shadow-glow)]">
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <span className="text-sm font-semibold uppercase tracking-widest text-primary">Edit profile</span>
          <button type="button" onClick={() => onClose()}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" aria-label="Close">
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
                  <button key={preset.key} type="button"
                    onClick={() => setAvatarKey(selected ? null : preset.key)}
                    className={`group relative aspect-square overflow-hidden rounded-2xl border-2 transition-all ${
                      selected ? "border-primary shadow-[var(--shadow-glow)]" : "border-transparent hover:border-primary/40"}`}
                    aria-pressed={selected} title={preset.label}>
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
          </div>
          <div className="mb-4 space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="displayName">Display name</Label>
              <span className={`text-[11px] ${displayName.length > NAME_MAX ? "text-destructive" : "text-muted-foreground"}`}>
                {displayName.length}/{NAME_MAX}
              </span>
            </div>
            <Input id="displayName" value={displayName} onChange={(e) => setDisplayName(e.target.value)}
              placeholder="How you appear on Watch'Clock" className="bg-background/50" />
            {nameError && <p className="text-[11px] text-destructive">{nameError}</p>}
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="bio">Bio</Label>
              <span className={`text-[11px] ${bio.length > BIO_MAX ? "text-destructive" : "text-muted-foreground"}`}>
                {bio.length}/{BIO_MAX}
              </span>
            </div>
            <Textarea id="bio" value={bio} onChange={(e) => setBio(e.target.value)}
              placeholder="A line about what you love watching…" className="min-h-[90px] resize-none bg-background/50" />
            {bioError && <p className="text-[11px] text-destructive">{bioError}</p>}
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
          <Button variant="ghost" onClick={() => onClose()}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={!canSave || save.isPending}>
            {save.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />}
            Save changes
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}