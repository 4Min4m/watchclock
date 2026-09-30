import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PosterImage } from "@/components/media/PosterImage";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { UpNextRow } from "@/lib/types";

/**
 * "Log a watch" — the primary action, opened from the desktop header button
 * and the mobile centre tab. It lists the user's Up next queue (the common
 * case) and logs the next unwatched episode of any row in one tap. Data +
 * mutation mirror the dashboard exactly (get_up_next RPC, an insert into
 * user_watch_history with source:"manual"), so behaviour and invalidation
 * stay identical to logging from Up next.
 */
export function LogWatchSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [query, setQuery] = useState("");

  const upNext = useQuery({
    enabled: !!user?.id && open,
    queryKey: ["up-next", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_up_next", { p_limit: 50 });
      if (error) throw error;
      return (data ?? []) as UpNextRow[];
    },
  });

  const rows = useMemo(() => {
    const all = upNext.data ?? [];
    const q = query.trim().toLowerCase();
    return q ? all.filter((r) => r.show_name.toLowerCase().includes(q)) : all;
  }, [upNext.data, query]);

  const log = useMutation({
    mutationFn: async (item: UpNextRow) => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase.from("user_watch_history").insert({
        user_id: user.id,
        episode_id: item.episode_id,
        watched_at: new Date().toISOString(),
        source: "manual",
      });
      if (error) throw error;
      return item;
    },
    onSuccess: (item) => {
      const code = `S${String(item.season_number).padStart(2, "0")}·E${String(item.episode_number).padStart(2, "0")}`;
      toast.success(`Logged ${item.show_name} ${code}`);
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["recent-tv"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
      qc.invalidateQueries({ queryKey: ["calendar"] });
      qc.invalidateQueries({ queryKey: ["profile-stats"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle className="text-[15px] font-bold tracking-tight">
            Log a watch
          </DialogTitle>
        </DialogHeader>

        <div className="border-b border-border px-5 py-3">
          <div className="flex h-9 items-center gap-2 rounded-lg border border-border-control px-3">
            <Search className="h-4 w-4 text-faint-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your shows"
              className="h-full flex-1 bg-transparent text-sm outline-none placeholder:text-faint-foreground"
            />
          </div>
        </div>

        <div className="max-h-[52vh] overflow-y-auto px-2 py-2">
          {upNext.isLoading ? (
            <div className="space-y-1 p-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-16 rounded-lg bg-surface" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-muted-foreground">
              {query ? "No matching shows in your queue." : "Nothing queued to log."}
            </div>
          ) : (
            rows.map((item) => {
              const code = `S${String(item.season_number).padStart(2, "0")}·E${String(item.episode_number).padStart(2, "0")}`;
              const pending = log.isPending && log.variables?.episode_id === item.episode_id;
              return (
                <div
                  key={item.episode_id}
                  className="flex items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-surface"
                >
                  <PosterImage
                    path={item.poster_path}
                    alt={item.show_name}
                    className="h-[54px] w-9 shrink-0 rounded-[5px]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{item.show_name}</div>
                    <div className="truncate text-[12px] text-muted-foreground">
                      <span className="font-mono-labels text-[#C9C9CF]">{code}</span>
                      {item.episode_name ? (
                        <>
                          <span className="text-[#3A3A42]"> · </span>
                          {item.episode_name}
                        </>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => log.mutate(item)}
                    className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-primary px-3 text-[13px] font-semibold text-primary transition-colors hover:bg-primary/10 disabled:opacity-60"
                    aria-label={`Log ${item.show_name} ${code} watched`}
                  >
                    {pending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Check className="h-4 w-4" />
                    )}
                    Log
                  </button>
                </div>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
