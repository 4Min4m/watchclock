import { Link, useRouterState, getRouteApi } from "@tanstack/react-router";
import { motion } from "framer-motion";
import {
  Rss, LayoutDashboard, CalendarDays, Tv, History, Bookmark,
  Upload, Settings, LogOut, Menu, X, User, Film,
} from "lucide-react";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { resolveAvatar } from "@/lib/avatars";
import { UniversalSearch } from "@/components/layout/UniversalSearch";
import { Logo } from "@/components/brand/Logo";
import { ModeToggle } from "@/components/layout/ModeToggle";

const appRoute = getRouteApi("/_app");

const NAV = [
  { to: "/feed",      label: "Feed",      icon: Rss },
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { to: "/calendar",  label: "Calendar",  icon: CalendarDays },
  { to: "/shows",     label: "Shows",     icon: Tv },
  { to: "/history",   label: "History",   icon: History },
  { to: "/watchlist", label: "Watchlist", icon: Bookmark },
  { to: "/profile",   label: "Profile",   icon: User },
  { to: "/import",    label: "Import",    icon: Upload },
  { to: "/settings",  label: "Settings",  icon: Settings },
] as const;

export function Sidebar() {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <>
      {/* Mobile top bar */}
      <div className="sticky top-0 z-40 flex items-center justify-between border-b border-border bg-background/80 px-4 py-3 backdrop-blur-xl md:hidden">
        <div className="flex items-center gap-2">
          <Logo className="h-7 w-7" />
          <span className="font-semibold">
            Watch<span className="text-primary">'</span>Clock
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label="Open menu"
        >
          <Menu className="h-5 w-5" />
        </button>
      </div>

      {/* Desktop */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar md:flex">
        <SidebarBody />
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <motion.aside
            initial={{ x: -280 }}
            animate={{ x: 0 }}
            transition={{ type: "spring", damping: 25, stiffness: 220 }}
            className="relative flex h-full w-72 flex-col border-r border-sidebar-border bg-sidebar"
          >
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-3 rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Close menu"
            >
              <X className="h-5 w-5" />
            </button>
            <SidebarBody onNavigate={() => setMobileOpen(false)} />
          </motion.aside>
        </div>
      )}
    </>
  );
}

function SidebarBody({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { mode } = appRoute.useSearch();

  // Only the Watchlist⟷Movies item swaps with mode — pointing "Watchlist" at
  // the TV watchlist while in movie mode was the confusing seam. Everything
  // else (Shows flips internally via ?mode) stays put.
  const nav = NAV.map((item) =>
    item.to === "/watchlist" && mode === "movie"
      ? { to: "/movies" as const, label: "Movies", icon: Film }
      : item,
  );

  const { user, signOut } = useAuth();

  const profile = useQuery({
    enabled: !!user?.id,
    // Shared key with the profile page and dashboard greeting — saving in the
    // edit modal invalidates all three at once.
    queryKey: ["profile", user?.id],
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("display_name, username, avatar_url")
        .eq("id", user!.id)
        .maybeSingle();
      return data as {
        display_name: string | null;
        username: string | null;
        avatar_url: string | null;
      } | null;
    },
  });

  const avatarSrc = resolveAvatar(profile.data?.avatar_url);
  const displayName =
    profile.data?.display_name?.trim() ||
    profile.data?.username ||
    "You";
  const initials = displayName.slice(0, 2).toUpperCase();

  return (
    <div className="flex h-full flex-col p-4">
      {/* Logo */}
      <div className="mb-4 flex items-center gap-3 px-2 pt-2">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10">
          <Logo className="h-7 w-7" glow />
        </div>
        <div className="min-w-0">
          <div className="truncate text-base font-semibold tracking-tight">
            Watch<span className="text-primary">'</span>Clock
          </div>
          <div className="truncate text-[11px] uppercase tracking-widest text-muted-foreground">
            Cinematic tracker
          </div>
        </div>
      </div>

      {/* Mode toggle — its own full-width row, above search */}
      <div className="mb-4 px-1">
        <ModeToggle />
      </div>

      {/* Global search — the ⌘K listener is window-level, so it works anywhere */}
      <div className="mb-4 px-1">
        <UniversalSearch />
      </div>

      <nav className="flex-1 space-y-1">
        {nav.map((item) => {
          const active =
            pathname === item.to || pathname.startsWith(item.to + "/");
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={onNavigate}
              className={`group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors ${
                active
                  ? "text-foreground"
                  : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
              }`}
            >
              {active && (
                <motion.div
                  layoutId="activeNav"
                  className="absolute inset-0 rounded-lg bg-sidebar-accent"
                  transition={{ type: "spring", damping: 24, stiffness: 260 }}
                />
              )}
              {active && (
                <span className="absolute left-0 top-1/2 h-6 w-[3px] -translate-y-1/2 rounded-r-full bg-primary" />
              )}
              <Icon className="relative z-10 h-4 w-4 shrink-0" />
              <span className="relative z-10 font-medium">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* User card. Shows @username, never the email — the sidebar is on every
          page, so it's the most exposed surface in the app. */}
      <div className="mt-4 rounded-xl border border-sidebar-border bg-sidebar-accent/50 p-3">
        <div className="flex items-center gap-3">
          {avatarSrc ? (
            <img
              src={avatarSrc}
              alt=""
              className="h-9 w-9 shrink-0 rounded-full object-cover"
            />
          ) : (
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary to-primary/60 text-xs font-bold text-primary-foreground">
              {initials}
            </div>
          )}

          <Link
            to="/profile"
            onClick={onNavigate}
            className="min-w-0 flex-1 transition-colors hover:text-primary"
          >
            <div className="truncate text-sm font-medium">{displayName}</div>
            <div className="truncate text-xs text-muted-foreground">
              {profile.data?.username ? `@${profile.data.username}` : ""}
            </div>
          </Link>

          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            onClick={() => signOut()}
            aria-label="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
