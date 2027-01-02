import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bookmark, Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { track } from "@/lib/analytics";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

interface Marked { type: "tv" | "movie"; count: number; marked_at: string; previous_status: string | null }

/** Everything listed on Browse. Refetched on the next visit, so cards don't vanish or move under your thumb. */
const BROWSE_KEYS = new Set<unknown>([
  "browse-catalog", "library-show-ids", "personal-recs", "movie-picks", "tmdb-trending",
  "popular-fallback", "newest-movies",
]);

/**
 * Save and Watched on a Browse poster, without opening the title. Each button also undoes itself.
 * Place it next to the card's link, never inside it, in a `relative` parent.
 */
export function QuickActions({ id, name, source }: {
  id: number | string; name: string; source: "browse_card" | "recommendation_card";
}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [saved, setSaved] = useState(false);
  const [marked, setMarked] = useState<Marked | null>(null);
  const showId = Number(id);

  const refresh = () => {
    qc.invalidateQueries({ predicate: (q) => !BROWSE_KEYS.has(q.queryKey[0]) });
    qc.invalidateQueries({ predicate: (q) => BROWSE_KEYS.has(q.queryKey[0]), refetchType: "none" });
  };
  const onError = (e: unknown) => toast.error((e as Error).message);

  const save = useMutation({
    mutationFn: async (on: boolean) => {
      if (!user) throw new Error("Not signed in");
      // ignoreDuplicates / the status filter: never change a title that is further along already.
      const { error } = on
        ? await supabase.from("watchlist_items").upsert(
            { user_id: user.id, show_id: showId, status: "plan_to_watch" },
            { onConflict: "user_id,show_id", ignoreDuplicates: true },
          )
        : await supabase.from("watchlist_items").delete()
            .eq("user_id", user.id).eq("show_id", showId).eq("status", "plan_to_watch");
      if (error) throw error;
      return on;
    },
    onSuccess: (on) => {
      setSaved(on);
      toast.success(on ? `${name} is on your watchlist` : `${name} removed from your watchlist`);
      if (on) track("watchlist_item_added", { source, status: "plan_to_watch" });
      refresh();
    },
    onError,
  });

  const undo = useMutation({
    mutationFn: async (m: Marked) => {
      const { error } = await supabase.rpc("undo_title_watched", {
        p_show_id: showId, p_marked_at: m.marked_at, p_previous_status: m.previous_status,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setMarked(null);
      toast.success(`${name} is no longer marked watched`);
      refresh();
    },
    onError,
  });

  const mark = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("mark_title_watched", { p_show_id: showId });
      if (error) throw error;
      return data as Marked;
    },
    onSuccess: (m) => {
      if (m.count === 0) {
        toast.info(m.type === "movie" ? `You've already watched ${name}` : `${name} has no new episodes to mark`);
        return;
      }
      setMarked(m);
      toast.success(
        m.type === "movie" ? `Watched ${name}`
          : `Watched ${name}: ${m.count.toLocaleString()} ${m.count === 1 ? "episode" : "episodes"}`,
        { duration: 8000, action: { label: "Undo", onClick: () => undo.mutate(m) } },
      );
      if (m.type === "movie") track("movie_watched", { source });
      else track("show_marked_watched", { episodes: m.count });
      refresh();
    },
    onError,
  });

  const busy = save.isPending || mark.isPending || undo.isPending;
  const button = (on: boolean) =>
    `grid h-10 w-10 place-items-center rounded-full border backdrop-blur transition-colors disabled:opacity-70 ${
      on ? "border-primary bg-primary text-primary-foreground"
        : "border-white/15 bg-background/80 text-foreground hover:border-primary hover:text-primary"}`;

  return (
    <div className="absolute right-2 top-2 flex gap-1.5">
      {!marked && (
        <button type="button" className={button(saved)} disabled={busy} aria-pressed={saved}
          onClick={() => save.mutate(!saved)} title="Watchlist" aria-label={`Save ${name} to watchlist`}>
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bookmark className={`h-4 w-4 ${saved ? "fill-current" : ""}`} />}
        </button>
      )}
      <button type="button" className={button(!!marked)} disabled={busy} aria-pressed={!!marked}
        onClick={() => (marked ? undo.mutate(marked) : mark.mutate())} title="Watched" aria-label={`Mark ${name} watched`}>
        {mark.isPending || undo.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
      </button>
    </div>
  );
}
