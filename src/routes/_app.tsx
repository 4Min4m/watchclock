import {
  createFileRoute,
  Outlet,
  redirect,
  retainSearchParams,
} from "@tanstack/react-router";
import type { SearchSchemaInput } from "@tanstack/react-router";
import { Sidebar } from "@/components/layout/Sidebar";
import { AppHeader } from "@/components/layout/AppHeader";
import { UniversalSearch } from "@/components/layout/UniversalSearch";
import { OpenSearchProvider } from "@/components/layout/search-context";
import { Logo } from "@/components/brand/Logo";
import { isServiceError } from "@/lib/load-error";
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
  // INPUT type is `mode?` (SearchSchemaInput marker), OUTPUT is `mode`
  // (always resolved). Without the optional input, every <Link>/navigate to
  // an _app child was typed as requiring `search: { mode }` — ~50 tsc errors
  // that retainSearchParams (a runtime middleware) can't satisfy at the type
  // level.
  validateSearch: (search: { mode?: AppMode } & SearchSchemaInput): { mode: AppMode } => ({
    mode:
      search.mode === "movie" ? "movie"
      : search.mode === "tv" ? "tv"
      : storedMode(),
  }),
  search: {
    middlewares: [retainSearchParams(["mode"])],
  },
  beforeLoad: async ({ location }) => {
    // An expired session is renewed here. If the service is down that fails (or takes half a minute):
    // say so, instead of a blank page and then the login form, as if they had been signed out.
    const { data: { session }, error } = await Promise.race([
      supabase.auth.getSession(),
      new Promise<never>((_, reject) => setTimeout(
        () => reject(Object.assign(new Error("Session check timed out"), { name: "ServiceTimeout" })), 12_000,
      )),
    ]);
    if (!session && isServiceError(error)) throw error;
    if (!session) {
      throw redirect({
        to: "/login",
        search: { redirect: location.href },
      });
    }
  },
  pendingComponent: Splash,
  component: AppLayout,
});

function Splash() {
  return (
    <div className="grid min-h-screen place-items-center bg-background" role="status" aria-label="Loading">
      <Logo className="h-12 w-12 animate-pulse" />
    </div>
  );
}

function AppLayout() {
  const { mode } = Route.useSearch();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchSeed, setSearchSeed] = useState("");

  // Persistence only (theme swap removed). This effect must survive — it's
  // what makes storedMode() work for fresh tabs with no ?mode in the URL.
  useEffect(() => {
    window.localStorage.setItem(MODE_STORAGE_KEY, mode);
  }, [mode]);

  return (
    <OpenSearchProvider
      value={(initialTerm?: string) => {
        setSearchSeed(initialTerm ?? "");
        setSearchOpen(true);
      }}
    >
      <div className="flex min-h-screen w-full overflow-x-hidden bg-background text-foreground">
        <Sidebar />

        {/* Desktop: header + scrolling main. Mobile: main only, with bottom
            padding so the fixed tab bar never covers content. Nothing here is
            position:fixed except the tab bar itself. */}
        <div className="flex min-w-0 flex-1 flex-col">
          <AppHeader />
          <main className="min-w-0 flex-1 pb-[92px] md:pb-0">
            <Outlet />
          </main>
        </div>

        <UniversalSearch open={searchOpen} onOpenChange={setSearchOpen} initialTerm={searchSeed} />
      </div>
    </OpenSearchProvider>
  );
}
