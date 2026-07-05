import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Clock, Undo2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/layout/PageHeader";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import { format, formatDistanceToNow, isSameDay, parseISO } from "date-fns";
import { toast } from "sonner";
import type { Show, Episode } from "@/lib/types";

export const Route = createFileRoute("/_app/history")({
  ssr: false,
  component: HistoryPage,
});

interface Row {
  id: string;
  watched_at: string;
  episode_id: string | number;
  shows: Show | Show[] | null;
  episodes: Episode | Episode[] | null;
}

function HistoryPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({
    enabled: !!user?.id,
    queryKey: ["history", user?.id],
    queryFn: async () => {
      const { data } = await supabase
        .from("user_watch_history")
        .select("id, watched_at, episode_id, shows(*), episodes(*)")
        .eq("user_id", user!.id)
        .order("watched_at", { ascending: false })
        .limit(200);
      return (data ?? []) as unknown as Row[];
    },
  });
  const undo = useMutation({
    mutationFn: async (id: string) => {
      await supabase.from("user_watch_history").delete().eq("id", id);
    },
    onSuccess: () => {
      toast.success("Undone");
      qc.invalidateQueries({ queryKey: ["history"] });
    },
  });

  const groups = groupByDay(q.data ?? []);

  return (
    <div className="mx-auto max-w-4xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Timeline"
        title="Watch history"
        subtitle="Every episode you've marked as watched, chronologically."
      />
      {q.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        <div className="rounded-3xl border border-border bg-card p-10 text-center">
          <Clock className="mx-auto h-8 w-8 text-primary" />
          <h3 className="mt-3 text-xl font-semibold">No history yet</h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            Mark episodes as watched to start building your timeline.
          </p>
        </div>
      ) : (
        <div className="relative pl-6">
          <div className="absolute left-[10px] top-0 h-full w-px bg-border" />
          {groups.map(({ day, rows }, gi) => (
            <motion.div
              key={day.toISOString()}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: gi * 0.03 }}
              className="mb-8"
            >
              <div className="mb-3 flex items-center gap-3">
                <div className="relative -ml-6 grid h-5 w-5 place-items-center rounded-full border-2 border-primary bg-background">
                  <div className="h-1.5 w-1.5 rounded-full bg-primary" />
                </div>
                <div>
                  <div className="text-sm font-medium">{format(day, "EEEE, MMM d")}</div>
                  <div className="text-xs text-muted-foreground">
                    {rows.length} episode{rows.length === 1 ? "" : "s"}
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                {rows.map((r) => {
                  const s = Array.isArray(r.shows) ? r.shows[0] : r.shows;
                  const e = Array.isArray(r.episodes) ? r.episodes[0] : r.episodes;
                  return (
                    <div
                      key={r.id}
                      className="flex items-center gap-4 rounded-2xl border border-border bg-card p-3 transition-colors hover:bg-[color:var(--surface-elevated)]"
                    >
                      <PosterImage
                        path={s?.poster_path}
                        alt={s?.name ?? "show"}
                        className="aspect-[2/3] h-16 w-11 shrink-0 rounded-md"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">
                          {s?.name ?? "Unknown show"}
                        </div>
                        <div className="truncate text-xs text-muted-foreground">
                          {e
                            ? `S${e.season_number}·E${e.episode_number}${e.name ? " — " + e.name : ""}`
                            : "Episode watched"}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {formatDistanceToNow(parseISO(r.watched_at), { addSuffix: true })}
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => undo.mutate(r.id)}
                        className="shrink-0 text-muted-foreground hover:text-destructive"
                      >
                        <Undo2 className="mr-1 h-3.5 w-3.5" />
                        Undo
                      </Button>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}

function groupByDay(rows: Row[]) {
  const out: Array<{ day: Date; rows: Row[] }> = [];
  for (const r of rows) {
    const d = parseISO(r.watched_at);
    const last = out[out.length - 1];
    if (last && isSameDay(last.day, d)) last.rows.push(r);
    else out.push({ day: d, rows: [r] });
  }
  return out;
}