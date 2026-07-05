import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { useMemo, useState } from "react";
import {
  Heart,
  Play,
  Bookmark,
  ChevronDown,
  Check,
  MessageCircle,
  Sparkles,
  Vote,
} from "lucide-react";
import { supabase, backdropUrl } from "@/lib/supabase";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth";
import { formatDistanceToNow } from "date-fns";
import type { Show, Season, Episode } from "@/lib/types";
import { parseShowSlug } from "@/lib/types";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/shows/$slug")({
  ssr: false,
  component: ShowDetail,
});

const EMOJI = ["🔥", "😭", "😱", "❤️", "😂", "🤯"];

function ShowDetail() {
  const { slug } = Route.useParams();
  const { id } = parseShowSlug(slug);
  const { user } = useAuth();
  const qc = useQueryClient();

  const showQ = useQuery({
    queryKey: ["show", id],
    queryFn: async () => {
      const { data } = await supabase
        .from("shows")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      return data as Show | null;
    },
  });

  const seasonsQ = useQuery({
    queryKey: ["seasons", id],
    queryFn: async () => {
      const { data } = await supabase
        .from("seasons")
        .select("*")
        .eq("show_id", id)
        .order("season_number", { ascending: true });
      return (data ?? []) as Season[];
    },
  });

  const episodesQ = useQuery({
    queryKey: ["episodes", id],
    queryFn: async () => {
      const { data } = await supabase
        .from("episodes")
        .select("*")
        .eq("show_id", id)
        .order("season_number", { ascending: true })
        .order("episode_number", { ascending: true });
      return (data ?? []) as Episode[];
    },
  });

  const watchedQ = useQuery({
    enabled: !!user?.id,
    queryKey: ["watched", id, user?.id],
    queryFn: async () => {
      const { data } = await supabase
        .from("user_watch_history")
        .select("episode_id")
        .eq("user_id", user!.id)
        .eq("show_id", id);
      return new Set(((data ?? []) as Array<{ episode_id: string | number }>).map((r) => r.episode_id));
    },
  });

  const toggleEp = useMutation({
    mutationFn: async (ep: Episode) => {
      if (!user) throw new Error("Not signed in");
      const isWatched = watchedQ.data?.has(ep.id);
      if (isWatched) {
        await supabase
          .from("user_watch_history")
          .delete()
          .eq("user_id", user.id)
          .eq("episode_id", ep.id);
      } else {
        await supabase.from("user_watch_history").insert({
          user_id: user.id,
          episode_id: ep.id,
          show_id: ep.show_id,
          season_id: ep.season_id,
          watched_at: new Date().toISOString(),
        });
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["watched", id] }),
    onError: (e) => toast.error((e as Error).message),
  });

  const addWatchlist = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      await supabase.from("watchlist_items").insert({
        user_id: user.id,
        show_id: id,
        added_at: new Date().toISOString(),
      });
    },
    onSuccess: () => toast.success("Added to watchlist"),
    onError: (e) => toast.error((e as Error).message),
  });

  const show = showQ.data;
  const seasonsList = seasonsQ.data ?? [];
  const episodesBySeason = useMemo(() => {
    const map = new Map<number, Episode[]>();
    for (const e of episodesQ.data ?? []) {
      if (!map.has(e.season_number)) map.set(e.season_number, []);
      map.get(e.season_number)!.push(e);
    }
    return map;
  }, [episodesQ.data]);

  const watchedSet = watchedQ.data ?? new Set();
  const totalEps = episodesQ.data?.length ?? 0;
  const watchedEps = (episodesQ.data ?? []).filter((e) => watchedSet.has(e.id)).length;
  const overallPct = totalEps ? Math.round((watchedEps / totalEps) * 100) : 0;

  if (showQ.isLoading) {
    return (
      <div className="min-h-screen p-10">
        <div className="h-96 animate-pulse rounded-3xl bg-muted" />
      </div>
    );
  }
  if (!show) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-24 text-center">
        <h1 className="text-2xl font-semibold">Show not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This show doesn't exist or hasn't been enriched yet.
        </p>
        <Button asChild className="mt-6">
          <Link to="/shows">Back to directory</Link>
        </Button>
      </div>
    );
  }

  const bg = backdropUrl(show.backdrop_path);

  return (
    <div className="relative min-h-screen">
      {/* Backdrop */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[520px] overflow-hidden">
        {bg ? (
          <>
            <img
              src={bg}
              alt=""
              className="h-full w-full object-cover object-top"
              style={{ filter: "blur(2px) brightness(0.55) saturate(1.1)" }}
            />
            <div className="absolute inset-0 bg-gradient-to-b from-background/40 via-background/70 to-background" />
          </>
        ) : (
          <div
            className="h-full w-full"
            style={{ background: "var(--gradient-radial-amber)" }}
          />
        )}
      </div>

      <div className="relative mx-auto max-w-7xl px-6 pb-20 pt-16 md:px-10 md:pt-24">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="grid gap-8 md:grid-cols-[280px_1fr]"
        >
          <PosterImage
            path={show.poster_path}
            alt={show.name}
            className="aspect-[2/3] w-full max-w-[280px] rounded-2xl border border-border shadow-[var(--shadow-card)]"
          />
          <div className="min-w-0">
            {show.genres && show.genres.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-1.5">
                {show.genres.slice(0, 4).map((g) => (
                  <span
                    key={g}
                    className="rounded-full border border-border bg-card/60 px-2.5 py-0.5 text-[11px] text-muted-foreground backdrop-blur"
                  >
                    {g}
                  </span>
                ))}
              </div>
            )}
            <h1 className="text-4xl font-semibold tracking-tight text-foreground md:text-5xl">
              {show.name}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              {show.first_air_date && (
                <span>{show.first_air_date.slice(0, 4)}</span>
              )}
              {show.network && <span>· {show.network}</span>}
              {show.status && <span>· {show.status}</span>}
            </div>
            {show.overview && (
              <p className="mt-4 max-w-2xl text-sm leading-relaxed text-foreground/80">
                {show.overview}
              </p>
            )}

            <div className="mt-6 max-w-md">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Overall progress</span>
                <span className="text-primary">
                  {watchedEps} / {totalEps} · {overallPct}%
                </span>
              </div>
              <Progress value={overallPct} className="h-1.5" />
            </div>

            <div className="mt-6 flex flex-wrap gap-2">
              <Button>
                <Play className="mr-1.5 h-4 w-4" />
                Mark as watching
              </Button>
              <Button variant="outline">
                <Heart className="mr-1.5 h-4 w-4" />
                Favorite
              </Button>
              <Button variant="outline" onClick={() => addWatchlist.mutate()}>
                <Bookmark className="mr-1.5 h-4 w-4" />
                Watchlist
              </Button>
            </div>
          </div>
        </motion.div>

        {/* Seasons */}
        <section className="mt-14">
          <h2 className="mb-4 text-lg font-semibold tracking-tight">
            Seasons & episodes
          </h2>
          <div className="space-y-3">
            {seasonsList.length === 0 && (
              <div className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
                No seasons on file yet.
              </div>
            )}
            {seasonsList.map((season) => (
              <SeasonAccordion
                key={season.id}
                season={season}
                episodes={episodesBySeason.get(season.season_number) ?? []}
                watched={watchedSet}
                onToggle={(ep) => toggleEp.mutate(ep)}
              />
            ))}
          </div>
        </section>

        {/* Social hub */}
        <section className="mt-16 grid gap-6 md:grid-cols-2">
          <ReactionBar showId={id} />
          <CharacterPoll showId={id} />
        </section>

        <section className="mt-8">
          <CommentThread showId={id} />
        </section>
      </div>
    </div>
  );
}

function SeasonAccordion({
  season,
  episodes,
  watched,
  onToggle,
}: {
  season: Season;
  episodes: Episode[];
  watched: Set<string | number>;
  onToggle: (ep: Episode) => void;
}) {
  const [open, setOpen] = useState(false);
  const watchedInSeason = episodes.filter((e) => watched.has(e.id)).length;
  const pct = episodes.length ? (watchedInSeason / episodes.length) * 100 : 0;

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-4 p-4 text-left transition-colors hover:bg-[color:var(--surface-elevated)]"
      >
        <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary font-semibold">
          {season.season_number}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">
            {season.name ?? `Season ${season.season_number}`}
          </div>
          <div className="text-xs text-muted-foreground">
            {watchedInSeason} / {episodes.length} watched
          </div>
          <Progress value={pct} className="mt-2 h-1" />
        </div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>
      {open && (
        <motion.ul
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="divide-y divide-border border-t border-border"
        >
          {episodes.map((ep) => {
            const on = watched.has(ep.id);
            return (
              <li
                key={ep.id}
                className="flex items-center gap-4 px-4 py-3 transition-colors hover:bg-[color:var(--surface-elevated)]"
              >
                <Checkbox
                  checked={on}
                  onCheckedChange={() => onToggle(ep)}
                  className="data-[state=checked]:bg-primary data-[state=checked]:border-primary"
                />
                <div className="grid h-8 w-10 shrink-0 place-items-center rounded-md bg-muted text-xs text-muted-foreground">
                  {ep.episode_number}
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className={`truncate text-sm ${
                      on ? "text-muted-foreground line-through" : "text-foreground"
                    }`}
                  >
                    {ep.name ?? `Episode ${ep.episode_number}`}
                  </div>
                  {ep.air_date && (
                    <div className="text-[11px] text-muted-foreground">
                      {ep.air_date}
                    </div>
                  )}
                </div>
                {on && <Check className="h-4 w-4 text-primary" />}
              </li>
            );
          })}
          {episodes.length === 0 && (
            <li className="p-4 text-center text-xs text-muted-foreground">
              No episodes yet.
            </li>
          )}
        </motion.ul>
      )}
    </div>
  );
}

function ReactionBar({ showId }: { showId: string }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["reactions", showId],
    queryFn: async () => {
      const { data } = await supabase
        .from("episode_reactions")
        .select("emoji")
        .eq("show_id", showId);
      const counts: Record<string, number> = {};
      for (const r of (data ?? []) as Array<{ emoji: string }>) {
        counts[r.emoji] = (counts[r.emoji] ?? 0) + 1;
      }
      return counts;
    },
  });
  const mut = useMutation({
    mutationFn: async (emoji: string) => {
      if (!user) throw new Error("Sign in to react");
      await supabase
        .from("episode_reactions")
        .insert({ user_id: user.id, show_id: showId, emoji });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["reactions", showId] }),
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="mb-4 flex items-center gap-2 text-primary">
        <Sparkles className="h-4 w-4" />
        <span className="text-xs font-semibold uppercase tracking-widest">
          Reactions
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {EMOJI.map((e) => (
          <motion.button
            whileHover={{ scale: 1.08, y: -2 }}
            whileTap={{ scale: 0.9 }}
            key={e}
            type="button"
            onClick={() => mut.mutate(e)}
            className="flex items-center gap-2 rounded-full border border-border bg-background px-3 py-2 text-sm transition-colors hover:border-primary/40"
          >
            <span className="text-lg">{e}</span>
            <span className="text-xs text-muted-foreground">
              {q.data?.[e] ?? 0}
            </span>
          </motion.button>
        ))}
      </div>
    </div>
  );
}

function CharacterPoll({ showId }: { showId: string }) {
  const characters = [
    { id: "1", name: "The Hero" },
    { id: "2", name: "The Rival" },
    { id: "3", name: "The Mentor" },
  ];
  const [voted, setVoted] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["character-votes", showId],
    queryFn: async () => {
      const { data } = await supabase
        .from("character_votes")
        .select("character_id")
        .eq("show_id", showId);
      const counts: Record<string, number> = {};
      for (const r of (data ?? []) as Array<{ character_id: string }>) {
        counts[r.character_id] = (counts[r.character_id] ?? 0) + 1;
      }
      return counts;
    },
  });
  const total = Math.max(
    1,
    Object.values(q.data ?? {}).reduce((a, b) => a + b, 0),
  );
  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="mb-4 flex items-center gap-2 text-primary">
        <Vote className="h-4 w-4" />
        <span className="text-xs font-semibold uppercase tracking-widest">
          Fan favorite
        </span>
      </div>
      <div className="space-y-3">
        {characters.map((c) => {
          const count = q.data?.[c.id] ?? 0;
          const pct = (count / total) * 100;
          const active = voted === c.id;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setVoted(c.id)}
              className="relative block w-full overflow-hidden rounded-lg border border-border bg-background p-3 text-left transition-colors hover:border-primary/40"
            >
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${pct}%` }}
                transition={{ duration: 0.6, ease: "easeOut" }}
                className={`absolute inset-y-0 left-0 ${
                  active ? "bg-primary/25" : "bg-primary/10"
                }`}
              />
              <div className="relative flex items-center justify-between text-sm">
                <span className="font-medium">{c.name}</span>
                <span className="text-xs text-muted-foreground">
                  {count} vote{count === 1 ? "" : "s"}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function CommentThread({ showId }: { showId: string }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const q = useQuery({
    queryKey: ["comments", showId],
    queryFn: async () => {
      const { data } = await supabase
        .from("episode_comments")
        .select("id, content, created_at, user_id, profiles:user_id(display_name, avatar_url)")
        .eq("show_id", showId)
        .order("created_at", { ascending: false })
        .limit(50);
      return (data ?? []) as Array<{
        id: string;
        content: string;
        created_at: string;
        user_id: string;
        profiles: { display_name?: string; avatar_url?: string } | Array<{ display_name?: string; avatar_url?: string }> | null;
      }>;
    },
  });
  const mut = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Sign in to comment");
      if (!text.trim()) return;
      await supabase.from("episode_comments").insert({
        user_id: user.id,
        show_id: showId,
        content: text.trim(),
      });
      setText("");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["comments", showId] }),
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="mb-4 flex items-center gap-2 text-primary">
        <MessageCircle className="h-4 w-4" />
        <span className="text-xs font-semibold uppercase tracking-widest">
          Discussion
        </span>
      </div>
      <div className="mb-6 flex gap-3">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-bold text-primary">
          {(user?.email ?? "?").slice(0, 2).toUpperCase()}
        </div>
        <div className="flex-1 space-y-2">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Share your take on this show…"
            className="min-h-[80px] resize-none bg-background/50"
          />
          <div className="flex justify-end">
            <Button
              size="sm"
              onClick={() => mut.mutate()}
              disabled={!text.trim() || mut.isPending}
            >
              Post
            </Button>
          </div>
        </div>
      </div>
      <div className="space-y-4">
        {q.data?.length ? (
          q.data.map((c) => {
            const p = Array.isArray(c.profiles) ? c.profiles[0] : c.profiles;
            const name = p?.display_name ?? "Anonymous";
            return (
              <div key={c.id} className="flex gap-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted text-xs font-bold uppercase">
                  {name.slice(0, 2)}
                </div>
                <div className="min-w-0 flex-1 rounded-xl bg-background/50 p-3">
                  <div className="mb-1 flex items-center gap-2 text-xs">
                    <span className="font-medium text-foreground">{name}</span>
                    <span className="text-muted-foreground">
                      {formatDistanceToNow(new Date(c.created_at), { addSuffix: true })}
                    </span>
                  </div>
                  <p className="text-sm text-foreground/90">{c.content}</p>
                </div>
              </div>
            );
          })
        ) : (
          <div className="text-center text-sm text-muted-foreground">
            No comments yet — be the first.
          </div>
        )}
      </div>
    </div>
  );
}