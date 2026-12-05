import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Check, ChevronDown, Loader2, Undo2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import type { Season, Episode } from "@/lib/types";
import { toast } from "sonner";
import { track } from "@/lib/analytics";

export function SeasonAccordion({
  season,
  episodes,
  watched,
  onToggle,
  showId,
}: {
  season: Season;
  episodes: Episode[];
  watched: Set<number>;
  onToggle: (ep: Episode) => void;
  showId: number;
}) {
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  const qc = useQueryClient();

  const todayStr = new Date().toISOString().slice(0, 10);
  const airedEpisodes = episodes.filter((e) => !e.air_date || e.air_date <= todayStr);
  const watchedInSeason = episodes.filter((e) => watched.has(Number(e.id))).length;
  const allAiredWatched =
    airedEpisodes.length > 0 &&
    airedEpisodes.every((e) => watched.has(Number(e.id)));
  const pct = episodes.length ? (watchedInSeason / episodes.length) * 100 : 0;

  const bulkToggle = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      const rpc = allAiredWatched ? "unmark_season_watched" : "mark_season_watched";
      const { data, error } = await supabase.rpc(rpc, { p_season_id: season.id });
      if (error) throw error;
      return { count: data as number, wasUndo: allAiredWatched };
    },
    onSuccess: ({ count, wasUndo }) => {
      if (!wasUndo && count > 0) track("season_marked_watched", { episodes: count });
      toast.success(
        wasUndo
          ? `Removed ${count} episodes from history`
          : count === 0
          ? "Season already fully watched"
          : `Logged ${count} episodes`,
      );
      qc.invalidateQueries({ queryKey: ["watched"] });
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["library"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: ["calendar"] });
      qc.invalidateQueries({ queryKey: ["watchlist-entry", showId] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      {/* Header row: expand toggle (flex-1 button) + separate bulk button.
          Two sibling buttons — never nested — so both stay accessible. */}
      <div className="flex flex-wrap items-center gap-2 p-4">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-4 text-left"
        >
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary/10 font-semibold text-primary">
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

        {airedEpisodes.length > 0 && (
          <Button
            variant={allAiredWatched ? "ghost" : "outline"}
            size="sm"
            className="w-full shrink-0 sm:w-auto"
            disabled={bulkToggle.isPending}
            onClick={() => bulkToggle.mutate()}
          >
            {bulkToggle.isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : allAiredWatched ? (
              <Undo2 className="mr-1.5 h-3.5 w-3.5" />
            ) : (
              <Check className="mr-1.5 h-3.5 w-3.5" />
            )}
            {allAiredWatched
              ? "Undo season"
              : `Mark ${airedEpisodes.filter((e) => !watched.has(Number(e.id))).length} watched`}
          </Button>
        )}
      </div>
      {open && (
        <motion.ul
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="divide-y divide-border border-t border-border"
        >
          {episodes.map((ep) => {
            const on = watched.has(Number(ep.id));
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
                    <div className="text-[11px] text-muted-foreground">{ep.air_date}</div>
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
