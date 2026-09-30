import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Flame, Users } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PosterImage } from "@/components/media/PosterImage";
import { showSlug } from "@/lib/types";
import type { TrendingShow } from "@/lib/types";

export function TrendingRail() {
  const { user } = useAuth();
  const q = useQuery({
    enabled: !!user?.id,
    queryKey: ["trending-shows"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_trending_shows", { p_limit: 6 });
      if (error) throw error;
      return (data ?? []) as TrendingShow[];
    },
  });

  return (
    <div className="sticky top-6 rounded-2xl border border-border bg-card p-5">
      <div className="mb-4 flex items-center gap-2 text-primary">
        <Flame className="h-4 w-4" />
        <span className="text-xs font-semibold uppercase tracking-[0.18em]">
          Trending this week
        </span>
      </div>

      {q.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-12 animate-pulse rounded-lg bg-muted" />
          ))}
        </div>
      ) : (q.data?.length ?? 0) === 0 ? (
        <p className="text-xs text-muted-foreground">
          Nothing trending yet — activity from the community will show up here.
        </p>
      ) : (
        <div className="space-y-3">
          {q.data!.map((t, i) => (
            <Link
              key={t.show_id}
              to="/shows/$slug"
              params={{ slug: showSlug({ id: t.show_id, name: t.show_name }) }}
              className="group flex items-center gap-3"
            >
              <span className="w-4 shrink-0 text-center text-sm font-semibold text-muted-foreground">
                {i + 1}
              </span>
              <PosterImage
                path={t.poster_path}
                alt={t.show_name}
                className="aspect-[2/3] h-12 w-8 shrink-0 rounded"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium transition-colors group-hover:text-primary">
                  {t.show_name}
                </div>
                <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
                  <Users className="h-2.5 w-2.5" />
                  {t.watcher_count} watching
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
