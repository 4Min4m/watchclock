import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { motion } from "framer-motion";
import {
  Bookmark, Check, Film, Loader2, MessageCircle,
  Star, Trophy, UserPlus,
} from "lucide-react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import { resolveAvatar } from "@/lib/avatars";
import { ReportButton } from "@/components/moderation/ReportButton";
import { showSlug } from "@/lib/types";
import type { ActivityItem } from "@/lib/types";
import { toast } from "sonner";
import { track } from "@/lib/analytics";

export function ActivityCard({ item, index }: { item: ActivityItem; index: number }) {
  // Global text posts get their own layout — no synthetic "favorited" framing.
  if (item.kind === "posted_global") {
    return <GlobalPostCard item={item} index={index} />;
  }

  const avatar = resolveAvatar(item.actor_avatar);
  const when = formatDistanceToNow(parseISO(item.created_at), { addSuffix: true });

  const icon = {
    watched_episode: <Check className="h-3.5 w-3.5" />,
    watched_movie: <Film className="h-3.5 w-3.5" />,
    completed_show: <Trophy className="h-3.5 w-3.5" />,
    rated_show: <Star className="h-3.5 w-3.5" />,
    favorited_show: <Star className="h-3.5 w-3.5" />,
    commented_episode: <MessageCircle className="h-3.5 w-3.5" />,
    followed_user: <UserPlus className="h-3.5 w-3.5" />,
    posted_global: <MessageCircle className="h-3.5 w-3.5" />,
  }[item.kind];

  const showLink = item.show_id && item.show_name ? (
    <Link
      to="/shows/$slug"
      params={{ slug: showSlug({ id: item.show_id, name: item.show_name }) }}
      className="font-medium text-foreground hover:text-primary"
    >
      {item.show_name}
    </Link>
  ) : null;

  const actorLink = (
    <Link
      to="/profile"
      search={{ username: item.actor_username }}
      className="font-medium text-foreground hover:text-primary"
    >
      {item.actor_name}
    </Link>
  );

  // Sentence per kind. event_count > 1 means a collapsed binge.
  const sentence = (() => {
    switch (item.kind) {
      case "watched_episode":
        return item.event_count > 1 ? (
          <>{actorLink} watched <span className="text-primary">{item.event_count} episodes</span> of {showLink}</>
        ) : (
          <>
            {actorLink} watched {showLink}
            {item.season_number != null && (
              <span className="text-muted-foreground">
                {" "}S{String(item.season_number).padStart(2, "0")}·E
                {String(item.episode_number).padStart(2, "0")}
              </span>
            )}
          </>
        );
      case "watched_movie":
        return item.event_count > 1 ? (
          <>
            {actorLink} watched the movie {showLink}{" "}
            <span className="text-primary">×{item.event_count}</span>
          </>
        ) : (
          <>{actorLink} watched the movie {showLink}</>
        );
      case "completed_show":
        return <>{actorLink} finished {showLink} 🎉</>;
      case "rated_show":
        return (
          <>
            {actorLink} rated {showLink}{" "}
            <span className="text-primary">
              {String((item.metadata as { rating?: number } | null)?.rating ?? "")}★
            </span>
          </>
        );
      case "favorited_show":
        return item.is_global ? (
          <>{showLink} is an <span className="text-primary">editor's pick</span> this week</>
        ) : (
          <>{actorLink} added {showLink} to their favorites</>
        );
      case "commented_episode":
        return <>{actorLink} commented on {showLink}</>;
      case "followed_user":
        return (
          <>
            {actorLink} followed{" "}
            <Link
              to="/profile"
              search={{ username: item.target_username ?? "" }}
              className="font-medium text-foreground hover:text-primary"
            >
              {item.target_name}
            </Link>
          </>
        );
      // NOTE: "posted_global" is handled by an early return to <GlobalPostCard>
      // at the top of ActivityCard, so control-flow narrowing removes it from
      // item.kind here — a case for it below is unreachable dead code.
    }
  })();

  const excerpt =
    item.kind === "commented_episode"
      ? (item.metadata as { excerpt?: string } | null)?.excerpt
      : null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: Math.min(index * 0.02, 0.2) }}
      className={`flex gap-3 rounded-2xl border p-3.5 transition-colors hover:bg-[color:var(--surface-elevated)] ${
        item.is_global
          ? "border-primary/30 bg-primary/[0.03]"
          : "border-border bg-card"
      }`}
    >
      {/* Actor avatar */}
      <Link to="/profile" search={{ username: item.actor_username }} className="shrink-0">
        {avatar ? (
          <img src={avatar} alt="" className="h-9 w-9 rounded-full object-cover" />
        ) : (
          <div className="grid h-9 w-9 place-items-center rounded-full bg-primary/15 text-[11px] font-bold text-primary">
            {item.actor_name.slice(0, 2).toUpperCase()}
          </div>
        )}
      </Link>

      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <span className="mt-0.5 shrink-0 text-muted-foreground">{icon}</span>
          <div className="min-w-0 flex-1 text-sm leading-relaxed text-muted-foreground">
            {sentence}
          </div>
        </div>

        {excerpt && (
          <p className="mt-1.5 line-clamp-2 rounded-lg bg-background/50 px-3 py-2 text-xs text-foreground/80">
            {excerpt}
          </p>
        )}

        <div className="mt-1.5 flex items-center gap-3">
          <span className="text-[11px] text-muted-foreground">{when}</span>
          {/* Quick-add shortcut on show-bearing cards */}
          {item.show_id &&
            (item.kind === "watched_episode" ||
             item.kind === "watched_movie" ||
             item.kind === "completed_show" ||
             item.kind === "favorited_show") && (
              <QuickWatchlistButton showId={item.show_id} showName={item.show_name!} />
            )}
        </div>
      </div>

      {item.poster_path && item.show_id && item.show_name && (
        <Link
          to="/shows/$slug"
          params={{ slug: showSlug({ id: item.show_id, name: item.show_name }) }}
          className="shrink-0"
        >
          <PosterImage
            path={item.poster_path}
            alt={item.show_name}
            className="aspect-[2/3] h-16 w-11 rounded-md"
          />
        </Link>
      )}
    </motion.div>
  );
}

/* ------------------------------ global post card ----------------------------- */

function GlobalPostCard({ item, index }: { item: ActivityItem; index: number }) {
  const [showComments, setShowComments] = useState(false);
  const avatar = resolveAvatar(item.actor_avatar);
  const when = formatDistanceToNow(parseISO(item.created_at), { addSuffix: true });
  const text = (item.metadata as { text?: string } | null)?.text ?? "";

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: Math.min(index * 0.02, 0.2) }}
      className="rounded-2xl border border-primary/30 bg-primary/[0.04] p-5"
    >
      <div className="flex items-center gap-3">
        {avatar ? (
          <img src={avatar} alt="" className="h-9 w-9 rounded-full object-cover" />
        ) : (
          <div className="grid h-9 w-9 place-items-center rounded-full bg-primary/20 text-[11px] font-bold text-primary">
            {item.actor_name.slice(0, 2).toUpperCase()}
          </div>
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Link
              to="/profile"
              search={{ username: item.actor_username }}
              className="text-sm font-semibold hover:text-primary"
            >
              {item.actor_name}
            </Link>
            <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-primary">
              Team
            </span>
          </div>
          <span className="text-[11px] text-muted-foreground">{when}</span>
        </div>
      </div>

      <p className="mt-3 text-[15px] leading-relaxed text-foreground whitespace-pre-wrap">
        {text}
      </p>

      {item.show_id && item.show_name && (
        <Link
          to="/shows/$slug"
          params={{ slug: showSlug({ id: item.show_id, name: item.show_name }) }}
          className="mt-3 flex items-center gap-3 rounded-xl border border-border bg-card p-2 transition-colors hover:border-primary/40"
        >
          <PosterImage
            path={item.poster_path}
            alt={item.show_name}
            className="aspect-[2/3] h-14 w-10 rounded"
          />
          <span className="text-sm font-medium">{item.show_name}</span>
        </Link>
      )}

      <button
        type="button"
        onClick={() => setShowComments((v) => !v)}
        className="mt-3 inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-primary"
      >
        <MessageCircle className="h-3.5 w-3.5" />
        {item.comment_count > 0
          ? `${item.comment_count} ${item.comment_count === 1 ? "reply" : "replies"}`
          : "Reply"}
      </button>

      {showComments && <ActivityComments activityId={item.activity_id} />}
    </motion.div>
  );
}

/* ------------------------------ activity comments ----------------------------- */

function ActivityComments({ activityId }: { activityId: number }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [text, setText] = useState("");

  const q = useQuery({
    queryKey: ["activity-comments", activityId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_activity_comments", {
        p_activity_id: activityId,
      });
      if (error) throw error;
      return (data ?? []) as Array<{
        id: number; user_id: string; author_name: string; author_username: string;
        avatar_url: string | null; content: string; created_at: string; deleted_at: string | null;
      }>;
    },
  });

  const post = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Sign in to reply");
      const content = text.trim();
      if (!content) return;
      const { error } = await supabase
        .from("activity_comments")
        .insert({ activity_id: activityId, user_id: user.id, content });
      if (error) throw error;
      setText("");
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["activity-comments", activityId] });
      qc.invalidateQueries({ queryKey: ["activity-feed"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div className="mt-4 space-y-3 border-t border-border/60 pt-4">
      {q.data?.map((c) => {
        const av = resolveAvatar(c.avatar_url);
        return (
          <div key={c.id} className="flex gap-2.5">
            {av ? (
              <img src={av} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />
            ) : (
              <div className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-muted text-[9px] font-bold uppercase">
                {c.author_name.slice(0, 2)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <Link
                  to="/profile"
                  search={{ username: c.author_username }}
                  className="text-xs font-medium hover:text-primary"
                >
                  {c.author_name}
                </Link>
                <span className="text-[10px] text-muted-foreground">
                  {formatDistanceToNow(parseISO(c.created_at), { addSuffix: true })}
                </span>
                {user && user.id !== c.user_id && !c.deleted_at && (
                  <span className="ml-auto">
                    <ReportButton targetType="activity_comment" targetId={c.id} />
                  </span>
                )}
              </div>
              <p className="whitespace-pre-wrap break-words text-xs text-foreground/85">
                {c.content}
              </p>
            </div>
          </div>
        );
      })}

      <div className="flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && post.mutate()}
          placeholder="Add a reply…"
          maxLength={2000}
          className="flex-1 rounded-lg border border-border bg-background/60 px-3 py-1.5 text-xs outline-none focus:border-primary/40"
        />
        <Button size="sm" onClick={() => post.mutate()} disabled={!text.trim() || post.isPending}>
          {post.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : "Reply"}
        </Button>
      </div>
    </div>
  );
}

/** One-tap "+ Watchlist" straight from the feed. */
function QuickWatchlistButton({ showId, showName }: { showId: number; showName: string }) {
  const { user } = useAuth();
  const qc = useQueryClient();

  const add = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase.from("watchlist_items").upsert(
        { user_id: user.id, show_id: showId, status: "plan_to_watch" },
        { onConflict: "user_id,show_id" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(`${showName} added to your watchlist`);
      track("watchlist_item_added", { source: "feed_quick_add", status: "plan_to_watch" });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <button
      type="button"
      onClick={() => add.mutate()}
      disabled={add.isPending || add.isSuccess}
      className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-60"
    >
      {add.isPending ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : add.isSuccess ? (
        <Check className="h-3 w-3" />
      ) : (
        <Bookmark className="h-3 w-3" />
      )}
      {add.isSuccess ? "Added" : "Watchlist"}
    </button>
  );
}
