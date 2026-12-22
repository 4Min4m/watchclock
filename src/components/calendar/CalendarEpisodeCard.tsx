import { Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Undo2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PosterImage } from "@/components/media/PosterImage";
import type { CalendarEpisode } from "@/lib/types";
import { showSlug } from "@/lib/types";
import { toast } from "sonner";
import { track } from "@/lib/analytics";

/**
 * Agenda item. The row is a <div>; the poster + text is the only link, and the
 * watched toggle is a sibling button — no nested anchor, no
 * preventDefault/stopPropagation, correct tab order.
 *
 * One mutation, direction switches on ep.is_watched: insert to log, delete-all
 * to undo (delete-all is the only correct flip given rewatch histories —
 * verified against real Postgres). Invalidates every query a watch touches.
 */
export function CalendarEpisodeCard({ episode: ep }: { episode: CalendarEpisode }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const epCode = `S${String(ep.season_number).padStart(2, "0")}·E${String(ep.episode_number).padStart(2, "0")}`;

  const toggleWatched = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      if (ep.is_watched) {
        const { error } = await supabase
          .from("user_watch_history")
          .delete()
          .eq("user_id", user.id)
          .eq("episode_id", ep.episode_id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("user_watch_history").insert({
          user_id: user.id,
          episode_id: ep.episode_id,
          watched_at: new Date().toISOString(),
          source: "manual",
        });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      if (!ep.is_watched) track("episode_watched", { source: "calendar" });
      toast.success(
        ep.is_watched ? `Removed ${ep.show_name} ${epCode}` : `Logged ${ep.show_name} ${epCode}`,
      );
      qc.invalidateQueries({ queryKey: ["calendar"] });
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["library"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  // Local release time, in the viewer's own time zone and 12/24-hour convention.
  const airTime = ep.air_at
    ? new Date(ep.air_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : null;

  const tag = ep.is_series_premiere
    ? "Series premiere"
    : ep.is_season_finale
    ? "Season finale"
    : ep.is_season_premiere
    ? "Season premiere"
    : ep.episode_number === 1
    ? "New episode"
    : null;

  return (
    <div
      className={`flex items-center gap-3.5 rounded-xl bg-surface px-3.5 py-3 ${ep.is_watched ? "opacity-60" : ""}`}
    >
      <Link
        to="/shows/$slug"
        params={{ slug: showSlug({ id: ep.show_id, name: ep.show_name }) }}
        className="flex min-w-0 flex-1 items-center gap-3.5"
      >
        <PosterImage
          path={ep.poster_path}
          alt={ep.show_name}
          className="h-12 w-8 shrink-0 rounded-[5px]"
        />
        <div className="min-w-0 flex-1">
          <div className={`truncate text-[14.5px] font-semibold ${ep.is_watched ? "line-through" : ""}`}>
            {ep.show_name}
          </div>
          <div className="truncate text-[12.5px] text-muted-foreground">
            {airTime && (
              <>
                <span
                  className="font-mono-labels"
                  title={ep.air_time_source === "usual" ? "Usual release time for this service" : "Release time"}
                >
                  {ep.air_time_source === "usual" ? "~" : ""}
                  {airTime}
                </span>
                <span className="text-[#3A3A42]"> · </span>
              </>
            )}
            <span className="font-mono-labels text-[#C9C9CF]">{epCode}</span>
            {ep.episode_name ? (
              <>
                <span className="text-[#3A3A42]"> · </span>
                {ep.episode_name}
              </>
            ) : null}
          </div>
        </div>
      </Link>

      {tag && (
        <span className="hidden shrink-0 text-[12px] text-faint-foreground sm:block">{tag}</span>
      )}

      <button
        type="button"
        disabled={toggleWatched.isPending}
        onClick={() => toggleWatched.mutate()}
        className={`flex h-[34px] shrink-0 items-center gap-1.5 rounded-lg border px-3 text-[12.5px] font-semibold transition-colors disabled:opacity-60 ${
          ep.is_watched
            ? "border-border-control text-muted-foreground hover:text-foreground"
            : "border-primary text-primary hover:bg-primary/10"
        }`}
        aria-label={ep.is_watched ? `Undo watched: ${epCode}` : `Mark ${epCode} watched`}
      >
        {toggleWatched.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : ep.is_watched ? (
          <Undo2 className="h-4 w-4" />
        ) : (
          <Check className="h-4 w-4" />
        )}
        <span className="hidden sm:inline">{ep.is_watched ? "Undo" : "Watched"}</span>
      </button>
    </div>
  );
}
