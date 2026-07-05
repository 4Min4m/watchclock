import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Bookmark, Play, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/layout/PageHeader";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import type { Show } from "@/lib/types";
import { showSlug } from "@/lib/types";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/watchlist")({
  ssr: false,
  component: WatchlistPage,
});

function WatchlistPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({
    enabled: !!user?.id,
    queryKey: ["watchlist", user?.id],
    queryFn: async () => {
      const { data } = await supabase
        .from("watchlist_items")
        .select("id, added_at, show_id, shows(*)")
        .eq("user_id", user!.id)
        .order("added_at", { ascending: false });
      return (data ?? []) as Array<{
        id: string;
        added_at: string;
        show_id: number;
        shows: Show | Show[] | null;
      }>;
    },
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      await supabase.from("watchlist_items").delete().eq("id", id);
    },
    onSuccess: () => {
      toast.success("Removed from watchlist");
      qc.invalidateQueries({ queryKey: ["watchlist"] });
    },
  });

  const items = q.data ?? [];

  return (
    <div className="mx-auto max-w-7xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Saved for later"
        title="Your watchlist"
        subtitle="A curated queue of shows you're excited to start."
      />
      {q.isLoading ? (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-3xl border border-border bg-card p-10 text-center">
          <Bookmark className="mx-auto h-8 w-8 text-primary" />
          <h3 className="mt-3 text-xl font-semibold">Nothing saved yet</h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            Add shows from the directory or a show page to see them here.
          </p>
          <Button asChild className="mt-6">
            <Link to="/shows">Browse shows</Link>
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {items.map((it, i) => {
            const s = Array.isArray(it.shows) ? it.shows[0] : it.shows;
            if (!s) return null;
            return (
              <motion.div
                key={it.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: i * 0.03 }}
                className="group relative overflow-hidden rounded-xl border border-border bg-card transition-all hover:border-primary/40"
              >
                <Link to="/shows/$slug" params={{ slug: showSlug(s) }}>
                  <PosterImage
                    path={s.poster_path}
                    alt={s.name}
                    className="aspect-[2/3] w-full"
                  />
                </Link>
                <div className="p-3">
                  <div className="truncate text-sm font-medium">{s.name}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    Added {new Date(it.added_at).toLocaleDateString()}
                  </div>
                </div>
                <div className="absolute inset-x-3 bottom-14 flex gap-2 opacity-0 transition-opacity group-hover:opacity-100">
                  <Button size="sm" className="flex-1" asChild>
                    <Link to="/shows/$slug" params={{ slug: showSlug(s) }}>
                      <Play className="mr-1 h-3 w-3" /> Start
                    </Link>
                  </Button>
                </div>
                <button
                  type="button"
                  onClick={() => remove.mutate(it.id)}
                  className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-background/80 text-muted-foreground opacity-0 backdrop-blur transition-all hover:bg-destructive hover:text-destructive-foreground group-hover:opacity-100"
                  aria-label="Remove"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
  );
}