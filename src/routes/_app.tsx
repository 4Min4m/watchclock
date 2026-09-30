import {
  createFileRoute,
  Outlet,
  redirect,
  retainSearchParams,
} from "@tanstack/react-router";
import { Sidebar } from "@/components/layout/Sidebar";
import { AppHeader } from "@/components/layout/AppHeader";
import { LogWatchSheet } from "@/components/layout/LogWatchSheet";
import { supabase } from "@/lib/supabase";
import { useEffect, useState } from "react";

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
  const [logOpen, setLogOpen] = useState(false);

  // Persistence only (theme swap removed). This effect must survive — it's
  // what makes storedMode() work for fresh tabs with no ?mode in the URL.
  useEffect(() => {
    window.localStorage.setItem(MODE_STORAGE_KEY, mode);
  }, [mode]);

  return (
    <div className="flex min-h-screen w-full overflow-x-hidden bg-background text-foreground">
      <Sidebar onLogOpen={() => setLogOpen(true)} />

      {/* Desktop: header + scrolling main. Mobile: main only, with bottom
          padding so the fixed tab bar never covers content. Nothing here is
          position:fixed except the tab bar itself. */}
      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader onLogOpen={() => setLogOpen(true)} />
        <main className="min-w-0 flex-1 pb-[92px] md:pb-0">
          <Outlet />
        </main>
      </div>

      <LogWatchSheet open={logOpen} onOpenChange={setLogOpen} />
    </div>
  );
}
