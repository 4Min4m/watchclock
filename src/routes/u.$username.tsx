import { createFileRoute, Link } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { resolveAvatar } from "@/lib/avatars";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { Button } from "@/components/ui/button";
import { seo } from "@/lib/seo";
import { useProfileByUsername, useUserStats, useFavorites } from "@/components/profile/hooks";
import { StatsRow } from "@/components/profile/StatsRow";
import { FollowButton } from "@/components/profile/FollowButton";
import { ProfileSafetyActions } from "@/components/moderation/ProfileSafetyActions";
import { FavoritesShelf } from "@/components/profile/FavoritesShelf";
import { FollowListModal } from "@/components/profile/FollowListModal";

export const Route = createFileRoute("/u/$username")({
  ssr: false,
  head: ({ params }) => ({
    // Indexable and shareable, unlike the authenticated /profile route
    // (noindex) — the whole point of this page is to be a link people
    // actually send each other.
    meta: seo({
      title: `@${params.username}`,
      description: `See what @${params.username} is watching on Watch'Clock.`,
    }),
  }),
  component: PublicProfilePage,
});

function PublicProfilePage() {
  const { username } = Route.useParams();
  const { user } = useAuth(); // undefined for a signed-out visitor — that's expected here

  const profile = useProfileByUsername(username);
  const p = profile.data;
  const stats = useUserStats(p?.id);
  const favorites = useFavorites(p?.id);
  const isSelf = !!user && !!p && user.id === p.id;
  const [listModal, setListModal] = useState<"followers" | "following" | null>(null);

  if (profile.isLoading) {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <SiteHeader />
        <div className="mx-auto max-w-3xl px-6 py-24">
          <div className="h-72 animate-pulse rounded-3xl bg-[var(--surface)]" />
        </div>
        <SiteFooter />
      </div>
    );
  }

  if (!p) {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <SiteHeader />
        <div className="mx-auto max-w-2xl px-6 py-24 text-center">
          <h1 className="text-2xl font-semibold">Profile not found</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            No one on Watch'Clock goes by @{username}.
          </p>
          <Button asChild className="mt-6"><Link to="/">Back home</Link></Button>
        </div>
        <SiteFooter />
      </div>
    );
  }

  const displayName = p.display_name?.trim() || p.username || "User";
  const avatarSrc = resolveAvatar(p.avatar_url);
  const initials = displayName.slice(0, 2).toUpperCase();

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />

      <div className="mx-auto max-w-3xl px-6 py-10 md:px-10 md:py-14">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="relative overflow-hidden rounded-3xl border border-border bg-card"
        >
          <div className="relative h-32 md:h-40">
            <div className="absolute inset-0" style={{ background: "transparent" }} />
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
                <h1 className="truncate text-2xl font-semibold tracking-tight">{displayName}</h1>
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
                <Button asChild variant="outline" className="mb-1">
                  <Link to="/profile">Edit in app</Link>
                </Button>
              ) : user ? (
                <div className="flex flex-wrap items-center gap-2">
                  <FollowButton viewerId={user.id} targetId={p.id} className="mb-1" />
                  <ProfileSafetyActions viewerId={user.id} targetId={p.id} username={p.username ?? "this user"} />
                </div>
              ) : (
                <Button asChild className="mb-1">
                  <Link to="/login">Sign in to follow</Link>
                </Button>
              )}
            </div>

            <StatsRow stats={stats.data} loading={stats.isLoading} />

            <div className="mt-6">
              <div className="text-[11px] font-medium uppercase tracking-widest text-muted-foreground">
                Bio
              </div>
              <p className="mt-1 text-sm leading-relaxed text-foreground/85">
                {p.bio?.trim() || (
                  <span className="italic text-muted-foreground">No bio yet.</span>
                )}
              </p>
            </div>
          </div>
        </motion.div>

        <FavoritesShelf
          favorites={favorites.data ?? []}
          loading={favorites.isLoading}
          isSelf={false}
        />

        {!user && (
          <div className="mt-10 rounded-3xl border border-primary/20 bg-gradient-to-br from-[var(--surface-elevated)] to-[var(--surface)] p-8 text-center">
            <h2 className="text-xl font-semibold">Track your own shows on Watch'Clock</h2>
            <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
              Import your library in one step and get a profile like this one.
            </p>
            <Button asChild className="mt-5">
              <Link to="/login">Get started free</Link>
            </Button>
          </div>
        )}
      </div>

      <SiteFooter />

      <AnimatePresence>
        {listModal && (
          <FollowListModal
            userId={p.id}
            viewerId={user?.id}
            mode={listModal}
            onClose={() => setListModal(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
