import { getRouteApi, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Tv, Film } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import type { AppMode } from "@/routes/_app";

const appRoute = getRouteApi("/_app");

/** Surfaces with a different-ROUTE counterpart in the other mode. Everything
 *  else stays put — /shows is already param-driven, and dashboard/history
 *  become mode-aware in later steps rather than moving. */
function counterpartFor(pathname: string, next: AppMode): "/movies" | "/watchlist" | null {
  if (next === "movie" && pathname.startsWith("/watchlist")) return "/movies";
  if (next === "tv" && pathname.startsWith("/movies")) return "/watchlist";
  return null;
}

interface TypeCounts {
  tv_count: number;
  movie_count: number;
}

export function ModeToggle() {
  const { mode } = appRoute.useSearch();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { user } = useAuth();

  const counts = useQuery({
    // Strict boolean, as ever.
    enabled: !!user?.id,
    queryKey: ["watchlist-type-counts", user?.id],
    // Aggregate with no GROUP BY: the RPC returns exactly one row even on an
    // empty watchlist (zeros), so [0] is safe; ?? covers a null data edge.
    queryFn: async (): Promise<TypeCounts> => {
      const { data, error } = await supabase.rpc("get_watchlist_type_counts");
      if (error) throw error;
      return (data?.[0] ?? { tv_count: 0, movie_count: 0 }) as TypeCounts;
    },
    staleTime: 60_000,
  });

  const switchTo = (next: AppMode) => {
    if (next === mode) return;
    const dest = counterpartFor(pathname, next);
    if (dest) {
      navigate({ to: dest, search: { mode: next } });
    } else {
      navigate({ to: ".", search: (prev: { mode: AppMode }) => ({ ...prev, mode: next }) });
    }
  };

  return (
    <div className="flex w-full min-w-0 rounded-full border border-border bg-card p-1">
      <ModeTab
        active={mode === "tv"}
        icon={<Tv className="h-3.5 w-3.5" />}
        label="TV"
        count={counts.data?.tv_count}
        onClick={() => switchTo("tv")}
      />
      <ModeTab
        active={mode === "movie"}
        icon={<Film className="h-3.5 w-3.5" />}
        label="Movies"
        count={counts.data?.movie_count}
        onClick={() => switchTo("movie")}
      />
    </div>
  );
}

function ModeTab({
  active,
  icon,
  label,
  count,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  count: number | undefined;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      // min-w-0 + overflow-hidden are load-bearing: without them this flex
      // child expands to fit its text and spills out of a narrow sidebar.
      className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 overflow-hidden rounded-full px-2 py-1.5 text-xs font-medium transition-all ${
        active
          ? "bg-primary/10 text-primary"
          : "text-muted-foreground hover:text-foreground"
      }`}
    >
      <span className="shrink-0">{icon}</span>
      <span className="truncate">{label}</span>
      {count !== undefined && (
        <span
          className={`hidden shrink-0 text-[10px] tabular-nums lg:inline ${
            active ? "text-primary/70" : "text-muted-foreground/70"
          }`}
        >
          {count.toLocaleString()}
        </span>
      )}
    </button>
  );
}
