import {
  createFileRoute,
  Outlet,
  redirect,
  retainSearchParams,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { Sidebar } from "@/components/layout/Sidebar";
import { supabase } from "@/lib/supabase"; // Added for direct session verification

/** The app-wide TV/Movie mode. Lives in the URL (shareable links, working
 *  back button, clean query keys) with localStorage only supplying the
 *  DEFAULT for fresh navigations that don't carry the param. */
export type AppMode = "tv" | "movie";

const MODE_STORAGE_KEY = "watchclock.mode";

function storedMode(): AppMode {
  // ssr:false means this runs client-side, but guard anyway — route config
  // modules can be evaluated in places components aren't.
  if (typeof window === "undefined") return "tv";
  return window.localStorage.getItem(MODE_STORAGE_KEY) === "movie" ? "movie" : "tv";
}

export const Route = createFileRoute("/_app")({
  ssr: false,
  // Explicit URL value always wins; absence falls back to the user's last
  // choice. Deliberately NO stripSearchParams: once set, ?mode=tv stays
  // explicit in the URL — stripping it would make a deliberate "tv" flip
  // back to a stored "movie" on the next parse.
  validateSearch: (search: Record<string, unknown>): { mode: AppMode } => ({
    mode:
      search.mode === "movie" ? "movie"
      : search.mode === "tv" ? "tv"
      : storedMode(),
  }),
  search: {
    // Carries ?mode across every <Link> in the app without touching them.
    middlewares: [retainSearchParams(["mode"])],
  },
  // Route guard that executes before component loading
  beforeLoad: async ({ location }) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      throw redirect({
        to: "/login",
        search: { redirect: location.href }, // Preserves current URL to redirect back after login
      });
    }
  },
  component: AppLayout,
});

function AppLayout() {
  const { mode } = Route.useSearch();

  useEffect(() => {
    // documentElement, NOT the shell div: shadcn/sonner portal toasts,
    // dialogs, and dropdowns mount on <body>, outside this tree. Scoping
    // data-mode to the div would leave every portal amber in movie mode.
    document.documentElement.dataset.mode = mode;
    window.localStorage.setItem(MODE_STORAGE_KEY, mode);
    return () => {
      // Leaving the app shell (e.g. logout → /login) must not leak the
      // movie theme onto public pages.
      delete document.documentElement.dataset.mode;
    };
  }, [mode]);

  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      <Sidebar />
      <main className="min-w-0 flex-1">
        <Outlet />
      </main>
    </div>
  );
}