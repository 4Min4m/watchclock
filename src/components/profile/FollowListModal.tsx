import { Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { Loader2, X } from "lucide-react";
import { resolveAvatar } from "@/lib/avatars";
import { Button } from "@/components/ui/button";
import { useFollowList } from "./hooks";
import { FollowButton } from "./FollowButton";

export function FollowListModal({
  userId,
  viewerId,
  mode,
  onClose,
}: {
  userId: string;
  viewerId?: string;
  mode: "followers" | "following";
  onClose: () => void;
}) {
  const list = useFollowList(mode, userId, viewerId);
  const entries = list.data?.pages.flat() ?? [];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 grid place-items-center p-4"
    >
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        transition={{ type: "spring", damping: 26, stiffness: 300 }}
        className="relative z-10 flex max-h-[80vh] w-full max-w-sm flex-col overflow-hidden rounded-3xl border border-border bg-card"
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <span className="text-sm font-semibold capitalize">{mode}</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {/* isPending (not isLoading): a query that is disabled because the
              user id hasn't resolved yet is pending, not "loaded and empty".
              Treating it as empty is how this modal used to say "No followers
              yet" to people who have followers. */}
          {list.isPending ? (
            <div className="space-y-2 p-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-14 animate-pulse rounded-xl bg-muted" />
              ))}
            </div>
          ) : list.isError ? (
            <div className="p-6 text-center text-sm text-muted-foreground">
              Couldn't load this list.
              <div className="mt-3">
                <Button variant="outline" size="sm" onClick={() => list.refetch()}>
                  Try again
                </Button>
              </div>
            </div>
          ) : entries.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">
              {mode === "followers" ? "No followers yet." : "Not following anyone yet."}
            </p>
          ) : (
            <div className="space-y-1">
              {entries.map((entry) => {
                const avatar = resolveAvatar(entry.avatar_url);
                const name = entry.display_name?.trim() || entry.username || "User";
                const isViewer = entry.user_id === viewerId;
                return (
                  <div
                    key={entry.user_id}
                    className="flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-[color:var(--surface-elevated)]"
                  >
                    <Link
                      to="/u/$username"
                      params={{ username: entry.username ?? "" }}
                      onClick={onClose}
                      className="shrink-0"
                    >
                      {avatar ? (
                        <img src={avatar} alt="" className="h-10 w-10 rounded-full object-cover" />
                      ) : (
                        <div className="grid h-10 w-10 place-items-center rounded-full bg-primary/15 text-xs font-bold text-primary">
                          {name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                    </Link>
                    <Link
                      to="/u/$username"
                      params={{ username: entry.username ?? "" }}
                      onClick={onClose}
                      className="min-w-0 flex-1"
                    >
                      <div className="truncate text-sm font-medium">{name}</div>
                      {entry.username && (
                        <div className="truncate text-xs text-muted-foreground">
                          @{entry.username}
                        </div>
                      )}
                    </Link>
                    {viewerId && !isViewer && (
                      <FollowButton
                        viewerId={viewerId}
                        targetId={entry.user_id}
                        initialFollowing={entry.is_followed_by_viewer}
                        className="h-8 shrink-0 px-3 text-xs"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {list.hasNextPage && (
            <div className="flex justify-center pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => list.fetchNextPage()}
                disabled={list.isFetchingNextPage}
              >
                {list.isFetchingNextPage && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Load more
              </Button>
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
