import { LoadError } from "@/components/errors/LoadError";
import { loadFailed } from "@/lib/load-error";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Pencil, Share2 } from "lucide-react";
import { z } from "zod";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { resolveAvatar } from "@/lib/avatars";
import { seo } from "@/lib/seo";
import { toast } from "sonner";
import { StatsRow } from "@/components/profile/StatsRow";
import { FollowButton } from "@/components/profile/FollowButton";
import { ProfileSafetyActions } from "@/components/moderation/ProfileSafetyActions";
import { FavoritesShelf } from "@/components/profile/FavoritesShelf";
import { EditProfileModal } from "@/components/profile/EditProfileModal";
import { FollowListModal } from "@/components/profile/FollowListModal";
import { useProfileByUsername, useUserStats, useFavorites, useOwnProfile } from "@/components/profile/hooks";

/** /profile           -> your own profile
 *  /profile?username=x -> that person's public profile */
const searchSchema = z.object({ username: z.string().optional() });

export const Route = createFileRoute("/_app/profile")({
  ssr: false,
  validateSearch: searchSchema,
  head: () => ({ meta: seo({ title: "Profile", noindex: true }) }),
  component: ProfilePage,
});

/* ----------------------------- data hooks -------------------------------- */


/* ------------------------------- page ------------------------------------ */

function ProfilePage() {
  const { user } = useAuth();
  const { username } = Route.useSearch();

  // Public view resolves the uuid from the username first; self view uses
  // the session id directly.
  const byUsername = useProfileByUsername(username);
  const targetId = username ? byUsername.data?.id : user?.id;
  const isSelf = !!targetId && targetId === user?.id;

  const byId = useOwnProfile(username ? undefined : user?.id);
  const p = username ? byUsername.data : byId.data;

  const stats = useUserStats(targetId);
  const favorites = useFavorites(targetId);
  const [editing, setEditing] = useState(false);
  const [listModal, setListModal] = useState<"followers" | "following" | null>(null);

  const loading = username ? byUsername.isLoading : byId.isLoading;

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-14">
        <div className="h-72 animate-pulse rounded-3xl bg-muted" />
      </div>
    );
  }
  const failed = [username ? byUsername : byId, stats, favorites].find((q) => loadFailed(q));
  if (failed) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-14">
        <LoadError what={username ? "this profile" : "your profile"} error={failed.error} />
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
    p.display_name?.trim() || p.username || "User";
  const avatarSrc = resolveAvatar(p.avatar_url);
  const initials = displayName.slice(0, 2).toUpperCase();

  return (
    <div className="mx-auto max-w-3xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow={isSelf ? "Account" : "Member"}
        title={isSelf ? "Your profile" : displayName}
        subtitle={isSelf ? "How you appear across WatchClock." : undefined}
      />

      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="relative overflow-hidden rounded-3xl border border-border bg-card"
      >
        {/* Cinematic banner. The fade is confined to the BOTTOM half and the
            avatar row sits at z-10, so nothing overlaps the avatar. */}
        <div className="relative h-32 md:h-40">
          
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
              <div className="grid h-28 w-28 place-items-center rounded-3xl border-4 border-card bg-surface-elevated text-3xl font-bold text-foreground">
                {initials}
              </div>
            )}

            <div className="min-w-0 flex-1 pb-1">
              <h2 className="truncate text-2xl font-semibold tracking-tight">{displayName}</h2>
              {p.username && <div className="text-sm text-muted-foreground">@{p.username}</div>}
              <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
                <button
                  type="button"
                  onClick={() => setListModal("followers")}
                  className="hover:text-foreground"
                >
                  <span className="font-semibold text-foreground">
                    {(stats.data?.followers_count ?? 0).toLocaleString()}
                  </span>{" "}followers
                </button>
                <button
                  type="button"
                  onClick={() => setListModal("following")}
                  className="hover:text-foreground"
                >
                  <span className="font-semibold text-foreground">
                    {(stats.data?.following_count ?? 0).toLocaleString()}
                  </span>{" "}following
                </button>
              </div>
            </div>

            {isSelf ? (
              <div className="mb-1 flex gap-2">
                <Button variant="outline" onClick={() => setEditing(true)}>
                  <Pencil className="mr-1.5 h-4 w-4" /> Edit profile
                </Button>
                <Button
                  variant="outline"
                  disabled={!p.username}
                  title={p.username ? undefined : "Pick a username in Settings to get a shareable link"}
                  onClick={() => {
                    navigator.clipboard.writeText(`${window.location.origin}/u/${p.username}`);
                    toast.success("Profile link copied");
                  }}
                >
                  <Share2 className="mr-1.5 h-4 w-4" /> Share
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <FollowButton viewerId={user?.id} targetId={p.id} className="mb-1" />
                <ProfileSafetyActions viewerId={user?.id} targetId={p.id} username={p.username ?? "this user"} />
              </div>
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
        {listModal && (
          <FollowListModal
            // targetId comes from the session (self) or the username lookup
            // (public) — never from a possibly-partial cached profile row.
            userId={targetId ?? p.id}
            viewerId={user?.id}
            mode={listModal}
            onClose={() => setListModal(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
