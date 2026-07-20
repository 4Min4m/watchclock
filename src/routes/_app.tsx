import {
  createFileRoute,
  Outlet,
  redirect,
  retainSearchParams,
} from "@tanstack/react-router";
import { Sidebar } from "@/components/layout/Sidebar";
import { supabase } from "@/lib/supabase";

/** The app-wide TV/Movie mode. Lives in the URL (shareable links, working
 *  back button, clean query keys) with localStorage only supplying the
 *  DEFAULT for fresh navigations that don't carry the param. */
export type AppMode = "tv" | "movie";

const MODE_STORAGE_KEY = "watchclock.mode";

function storedMode(): AppMode {
  if (typeof window === "undefined") return "tv";
  return window.localStorage.getItem(MODE_STORAGE_KEY) === "movie" ? "movie" : "tv";
}

export const Route = createFileRoute("/_app")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): { mode: AppMode } => ({
    mode:
      search.mode === "movie" ? "movie"
      : search.mode === "tv" ? "tv"
      : storedMode(),
  }),
  search: {
    middlewares: [retainSearchParams(["mode"])],
  },
  beforeLoad: async ({ location }) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      throw redirect({
        to: "/login",
        search: { redirect: location.href },
      });
    }
  },
  component: AppLayout,
});

function AppLayout() {
  const { mode } = Route.useSearch();

  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      <Sidebar />
      <main className="min-w-0 flex-1">
        <Outlet />
      </main>
    </div>
  );
}