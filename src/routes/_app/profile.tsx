import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Check, Clock, Film, Loader2, Mail, Pencil, Star,
  Trophy, UserMinus, UserPlus, X, Zap,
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
import type { UserStats, FavoriteShow, ProfileRow } from "@/lib/types";
import { toast } from "sonner";
import { seo } from "@/lib/seo";

/** /profile           -> your own profile
 *  /profile?username=x -> that person's public profile */
const searchSchema = z.object({ username: z.string().optional() });

export const Route = createFileRoute("/_app/profile")({
  ssr: false,
  validateSearch: searchSchema,
  head: ({ search }) => ({
    meta: seo({
      title: search.username ? `@${search.username}` : "Your profile",
      description: search.username
        ? `See what @${search.username} is watching on WatchClock.`
        : "Your watch stats, favorites, and activity.",
    }),
  }),
  component: ProfilePage,
});

const BIO_MAX = 150;
const NAME_MAX = 50;
/** Episodes needed to unlock Cyborg Status. This is an ACHIEVEMENT, not a
 *  truncation — the real count is always shown alongside it. */
const CYBORG_THRESHOLD = 5000;

/* ----------------------------- data hooks -------------------------------- */

function useProfileById(userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["profile", userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, username, display_name, bio, avatar_url")
        .eq("id", userId!)
        .maybeSingle();
      if (error) throw error;
      return data as ProfileRow | null;
    },
  });
}

function useProfileByUsername(username?: string) {
  return useQuery({
    enabled: !!username,
    queryKey: ["profile-by-username", username],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_profile_by_username", {
        p_username: username,
      });
      if (error) throw error;
      return (Array.isArray(data) ? data[0] : data) as ProfileRow | null;
    },
  });
}

/** Reads the O(1) cached columns via get_user_stats — no live aggregation. */
function useUserStats(userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["user-stats", userId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_user_stats", { p_user_id: userId });
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as UserStats | null;
      return row ?? {
        total_episodes: 0, total_minutes: 0, completed_shows_count: 0,
        followers_count: 0, following_count: 0,
      };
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

/* ------------------------------- page ------------------------------------ */

function ProfilePage() {
  const { user } = useAuth();
  const { username } = Route.useSearch();

  // Public view resolves the uuid from the username first; self view uses
  // the session id directly.
  const byUsername = useProfileByUsername(username);
  const targetId = username ? byUsername.data?.id : user?.id;
  const isSelf = !!targetId && targetId === user?.id;

  const byId = useProfileById(username ? undefined : user?.id);
  const p = username ? byUsername.data : byId.data;

  const stats = useUserStats(targetId);
  const favorites = useFavorites(targetId);
  const [editing, setEditing] = useState(false);

  const loading = username ? byUsername.isLoading : byId.isLoading;

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-14">
        <div className="h-72 animate-pulse rounded-3xl bg-muted" />
      </div>
    );
  }
  if (!p) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-24 text-center">
        <h1 className="text-2xl font-semibold">Profile not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {username ? `No user with the handle @${username}.` : "Your profile isn't set up yet."}
        </p>
        <Button asChild className="mt-6"><Link to="/dashboard">Back to dashboard</Link></Button>
      </div>
    );
  }

  const displayName =
    p.display_name?.trim() || p.username || (isSelf ? user?.email?.split("@")[0] : "User") || "User";
  const avatarSrc = resolveAvatar(p.avatar_url);
  const initials = displayName.slice(0, 2).toUpperCase();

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
        {/* Cinematic banner. The fade is confined to the BOTTOM half and the
            avatar row sits at z-10, so nothing overlaps the avatar. */}
        <div className="relative h-32 md:h-40">
          <div className="absolute inset-0" style={{ background: "var(--gradient-radial-amber)" }} />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-b from-transparent to-card" />
        </div>

        <div className="px-6 pb-8 md:px-10">
          <div className="relative z-10 -mt-14 flex flex-wrap items-end gap-5">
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

            <div className="min-w-0 flex-1 pb-1">
              <h2 className="truncate text-2xl font-semibold tracking-tight">{displayName}</h2>
              {p.username && <div className="text-sm text-muted-foreground">@{p.username}</div>}
              <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
                <span>
                  <span className="font-semibold text-foreground">
                    {(stats.data?.followers_count ?? 0).toLocaleString()}
                  </span>{" "}followers
                </span>
                <span>
                  <span className="font-semibold text-foreground">
                    {(stats.data?.following_count ?? 0).toLocaleString()}
                  </span>{" "}following
                </span>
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

          <StatsRow stats={stats.data} loading={stats.isLoading} />

          <div className="mt-6 space-y-4">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-widest text-muted-foreground">
                Bio
              </div>
              <p className="mt-1 text-sm leading-relaxed text-foreground/85">
                {p.bio?.trim() || (
                  <span className="italic text-muted-foreground">
                    {isSelf
                      ? "No bio yet — add one to tell people what you love watching."
                      : "This member hasn't written a bio yet."}
                  </span>
                )}
              </p>
            </div>

            {/* Email is rendered ONLY for the signed-in owner. It comes from
                useAuth().user (always the VIEWER), so a public profile can't
                leak the target's email even by accident. */}
            {isSelf && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Mail className="h-4 w-4 shrink-0" />
                <span className="truncate">{user?.email}</span>
              </div>
            )}
          </div>
        </div>
      </motion.div>

      <FavoritesShelf
        favorites={favorites.data ?? []}
        loading={favorites.isLoading}
        isSelf={isSelf}
      />

      <AnimatePresence>
        {editing && isSelf && (
          <EditProfileModal profile={p} userId={user!.id} onClose={() => setEditing(false)} />
        )}
      </AnimatePresence>
    </div>
  );
}

/* ------------------------------ stats row -------------------------------- */

function StatsRow({ stats, loading }: { stats?: UserStats; loading: boolean }) {
  const minutes = stats?.total_minutes ?? 0;
  const episodes = stats?.total_episodes ?? 0;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const timeLabel = days > 0 ? `${days}d ${hours}h` : `${hours}h`;
  const isCyborg = episodes >= CYBORG_THRESHOLD;

  const tiles = [
    { icon: <Clock className="h-4 w-4" />, value: timeLabel, label: "Watched", glow: false },
    { icon: <Film className="h-4 w-4" />, value: episodes.toLocaleString(), label: "Episodes", glow: isCyborg },
    { icon: <Trophy className="h-4 w-4" />, value: (stats?.completed_shows_count ?? 0).toLocaleString(), label: "Completed", glow: false },
  ];

  return (
    <>
      <div className="mt-6 grid grid-cols-3 gap-3">
        {tiles.map((t, i) => (
          <motion.div
            key={t.label}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 + i * 0.05 }}
            className={`rounded-2xl border p-4 text-center transition-colors ${
              t.glow
                ? "border-cyan-400/40 bg-cyan-400/[0.04]"
                : "border-border bg-background/40"
            }`}
          >
            <div className={`mx-auto mb-1.5 flex items-center justify-center ${t.glow ? "text-cyan-300" : "text-primary"}`}>
              {t.icon}
            </div>
            <div className={`text-lg font-semibold tracking-tight ${t.glow ? "cyborg-glow" : ""}`}>
              {loading ? (
                <span className="inline-block h-5 w-12 animate-pulse rounded bg-muted" />
              ) : (
                t.value
              )}
            </div>
            <div className="text-[11px] uppercase tracking-widest text-muted-foreground">
              {t.label}
            </div>
          </motion.div>
        ))}
      </div>

      {isCyborg && !loading && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="mt-3 flex items-center gap-2.5 rounded-xl border border-cyan-400/40 bg-cyan-400/[0.06] px-4 py-2.5"
        >
          <Zap className="h-4 w-4 shrink-0 text-cyan-300" />
          <div className="text-xs">
            <span className="font-semibold text-cyan-300">Cyborg Status</span>
            <span className="ml-2 text-muted-foreground">
              {episodes.toLocaleString()} episodes logged. Your watch history exceeds human parameters.
            </span>
          </div>
        </motion.div>
      )}
    </>
  );
}

/* ---------------------------- follow button ------------------------------ */

function FollowButton({
  viewerId, targetId, className,
}: { viewerId?: string; targetId: string; className?: string }) {
  const qc = useQueryClient();
  const isFollowing = useIsFollowing(viewerId, targetId);

  const toggle = useMutation({
    mutationFn: async () => {
      if (!viewerId) throw new Error("Sign in to follow");
      if (isFollowing.data) {
        const { error } = await supabase
          .from("follows").delete()
          .eq("follower_id", viewerId).eq("following_id", targetId);
        if (error) throw error;
      } else {
        // RLS enforces follower_id = auth.uid(); a forged edge is rejected.
        const { error } = await supabase
          .from("follows")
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

  if (!viewerId) return null;
  const following = isFollowing.data;

  return (
    <Button
      onClick={() => toggle.mutate()}
      disabled={toggle.isPending || isFollowing.isLoading}
      variant={following ? "outline" : "default"}
      className={className}
    >
      {toggle.isPending ? (
        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
      ) : following ? (
        <UserMinus className="mr-1.5 h-4 w-4" />
      ) : (
        <UserPlus className="mr-1.5 h-4 w-4" />
      )}
      {following ? "Unfollow" : "Follow"}
    </Button>
  );
}

/* --------------------------- favorites shelf ----------------------------- */

function FavoritesShelf({
  favorites, loading, isSelf,
}: { favorites: FavoriteShow[]; loading: boolean; isSelf: boolean }) {
  if (loading) {
    return (
      <div className="mt-8">
        <div className="mb-3 h-3 w-20 animate-pulse rounded bg-muted" />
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
        <Star className="mx-auto mb-2 h-5 w-5 text-primary" />
        Pin up to 5 favorite shows from any show page to build your shelf.
      </div>
    ) : null;
  }

  return (
    <div className="mt-8">
      <div className="mb-3 flex items-center gap-2 text-primary">
        <Star className="h-4 w-4" />
        <span className="text-xs font-semibold uppercase tracking-[0.18em]">Favorites</span>
        <span className="text-[11px] text-muted-foreground">{favorites.length}/5</span>
      </div>
      <div className="-mx-6 flex snap-x gap-4 overflow-x-auto px-6 pb-2 md:-mx-10 md:px-10">
        {favorites.map((f, i) => (
          <motion.div
            key={f.show_id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
            className="w-28 shrink-0 snap-start"
          >
            <Link
              to="/shows/$slug"
              params={{ slug: showSlug({ id: f.show_id, name: f.show_name }) }}
              className="block overflow-hidden rounded-xl border border-border bg-card transition-all hover:border-primary/40"
            >
              <PosterImage path={f.poster_path} alt={f.show_name} className="aspect-[2/3] w-full" />
              <div className="truncate p-2 text-[11px] font-medium">{f.show_name}</div>
            </Link>
          </motion.div>
        ))}
      </div>
    </div>
  );
}

/* --------------------------- edit profile modal --------------------------- */

function EditProfileModal({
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
        className="relative z-10 w-full max-w-lg overflow-hidden rounded-3xl border border-border bg-card shadow-[var(--shadow-glow)]"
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
                        ? "border-primary shadow-[var(--shadow-glow)]"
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