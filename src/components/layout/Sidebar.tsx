import { Link, useRouterState } from "@tanstack/react-router";
import { motion } from "framer-motion";
import {
  Play, Library as LibraryIcon, Compass, CalendarDays, Users, Upload, Settings,
  LogOut, Search,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { resolveAvatar } from "@/lib/avatars";
import { TmdbAttributionCompact } from "@/components/brand/TmdbAttribution";
import { Wordmark } from "@/components/brand/Wordmark";
import { Logo } from "@/components/brand/Logo";
import { useOpenSearch } from "@/components/layout/search-context";
import { useOwnProfile } from "@/components/profile/hooks";
import { useIsAdmin } from "@/lib/admin";
import { ReportProblem } from "@/components/moderation/ReportProblem";

/**
 * Navigation: five primary destinations plus two secondary (Import, Settings).
 * Browse (/shows, the catalog) is its own destination again — it used to be
 * folded under Library's active state, so the rail said "Library" while the
 * user was looking at the catalog. Route paths are unchanged — the TV
 * Time-refugee IA is expressed through labels/grouping, not renames — so the
 * "Library" tab still lives at /watchlist (which absorbs History/Movies) and
 * "Friends" at /feed. Mode + global search moved to the top header
 * (AppHeader); this rail is navigation only.
 */
interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Extra path prefixes that should also light this item up as active. */
  alsoActiveOn?: string[];
  /** Match `to` exactly instead of as a prefix. Browse needs this: /shows/$slug
   *  (a title's detail page) is not "in" Browse — users land there from Up
   *  next, Library, Calendar, Friends and search alike. */
  exact?: boolean;
  /** Shown in the desktop rail but not the mobile tab bar (5-slot limit). */
  desktopOnly?: boolean;
}

const PRIMARY: NavItem[] = [
  { to: "/dashboard", label: "Up next", icon: Play },
  { to: "/watchlist", label: "Library", icon: LibraryIcon, alsoActiveOn: ["/history", "/movies"] },
  { to: "/shows", label: "Browse", icon: Compass, exact: true, desktopOnly: true },
  { to: "/calendar", label: "Calendar", icon: CalendarDays },
  { to: "/feed", label: "Friends", icon: Users },
];

const SECONDARY: NavItem[] = [
  { to: "/import", label: "Import", icon: Upload },
  { to: "/settings", label: "Settings", icon: Settings },
];

function isActive(pathname: string, item: NavItem): boolean {
  const norm = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const hit = (p: string) => norm === p || norm.startsWith(p + "/");
  if (item.exact) return norm === item.to;
  return hit(item.to) || (item.alsoActiveOn?.some(hit) ?? false);
}

/* ── Desktop rail + mobile bottom tab bar ─────────────────────────────── */

export function Sidebar() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  return (
    <>
      <DesktopRail pathname={pathname} />
      <MobileTabBar pathname={pathname} />
    </>
  );
}

const ADMIN: NavItem = { to: "/admin", label: "Admin", icon: Settings };

function DesktopRail({ pathname }: { pathname: string }) {
  // Only admins see the link; the page and its RPCs check again.
  const { isAdmin } = useIsAdmin();
  return (
    <aside className="sticky top-0 hidden h-screen w-[228px] shrink-0 flex-col border-r border-border bg-background px-[14px] py-5 md:flex">
      {/* Wordmark */}
      <Link to="/dashboard" className="mb-6 flex items-center gap-2.5 px-2">
        <Logo className="h-[26px] w-[26px]" />
        <span className="text-[15px] font-bold tracking-tight">
          <Wordmark />
        </span>
      </Link>

      <nav className="space-y-0.5">
        {PRIMARY.map((item) => (
          <NavRow key={item.to} item={item} active={isActive(pathname, item)} />
        ))}
      </nav>

      <div className="mx-2.5 my-3 border-t border-border" />

      <nav className="space-y-0.5">
        {SECONDARY.map((item) => (
          <SecondaryRow key={item.to} item={item} active={isActive(pathname, item)} />
        ))}
        {isAdmin && <SecondaryRow item={ADMIN} active={isActive(pathname, ADMIN)} />}
        <ReportProblem>
          <button
            type="button"
            className="flex w-full items-center rounded-[9px] px-2.5 py-2 text-left text-[13px] text-faint-foreground transition-colors hover:text-foreground"
          >
            Report a problem
          </button>
        </ReportProblem>
      </nav>

      <div className="mt-auto space-y-3">
        <TmdbAttributionCompact />
        <UserCard />
      </div>
    </aside>
  );
}

function NavRow({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      className={`group relative flex items-center gap-2.5 rounded-[9px] px-2.5 py-[9px] text-sm transition-colors ${
        active ? "text-foreground" : "text-muted-foreground hover:bg-surface-elevated hover:text-foreground"
      }`}
    >
      {active && (
        <motion.span
          layoutId="railActive"
          className="absolute inset-0 rounded-[9px] bg-surface-elevated"
          transition={{ type: "spring", damping: 26, stiffness: 260 }}
        />
      )}
      {active && (
        <span className="absolute left-0 top-1/2 h-[18px] w-[3px] -translate-y-1/2 rounded-r-[3px] bg-primary" />
      )}
      <Icon className={`relative z-10 h-4 w-4 shrink-0 ${active ? "text-primary" : ""}`} />
      <span className={`relative z-10 ${active ? "font-semibold" : "font-normal"}`}>
        {item.label}
      </span>
    </Link>
  );
}

function SecondaryRow({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <Link
      to={item.to}
      className={`flex items-center rounded-[9px] px-2.5 py-2 text-[13px] transition-colors ${
        active ? "text-foreground" : "text-faint-foreground hover:text-foreground"
      }`}
    >
      {item.label}
    </Link>
  );
}

function UserCard() {
  const { user, signOut } = useAuth();
  const profile = useOwnProfile(user?.id);

  const avatarSrc = resolveAvatar(profile.data?.avatar_url);
  const displayName =
    profile.data?.display_name?.trim() || profile.data?.username || "You";
  const initials = displayName.slice(0, 2).toUpperCase();

  return (
    <div className="flex items-center gap-2.5 rounded-[11px] border border-border p-2.5">
      {avatarSrc ? (
        <img src={avatarSrc} alt="" className="h-[30px] w-[30px] shrink-0 rounded-full object-cover" />
      ) : (
        <div className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-surface-elevated text-[11px] font-bold text-foreground">
          {initials}
        </div>
      )}
      <Link to="/profile" className="min-w-0 flex-1 transition-colors hover:text-primary">
        <div className="truncate text-[13px] font-semibold">{displayName}</div>
        <div className="truncate font-mono-labels text-[11px] text-faint-foreground">
          {profile.data?.username ? `@${profile.data.username}` : ""}
        </div>
      </Link>
      {/* Sign-out is slated to move into Settings; kept here until the Settings
          redesign lands so users aren't stranded. */}
      <button
        type="button"
        onClick={() => signOut()}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-faint-foreground transition-colors hover:bg-surface-elevated hover:text-foreground"
        aria-label="Sign out"
      >
        <LogOut className="h-4 w-4" />
      </button>
    </div>
  );
}

/* ── Mobile bottom tab bar with centre Search action ──────────────────── */

/**
 * Four tabs + a centre Search button. Browse isn't a tab here (a sixth slot
 * doesn't fit a 375px screen legibly); on mobile it's reached through search,
 * whose empty state links to the catalog, and via the Up next header.
 */
function MobileTabBar({ pathname }: { pathname: string }) {
  const openSearch = useOpenSearch();
  const tabs = PRIMARY.filter((i) => !i.desktopOnly);
  const left = tabs.slice(0, 2);
  const right = tabs.slice(2);
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 flex items-stretch justify-between border-t border-border bg-[#101014] px-3 pt-[9px] md:hidden"
      style={{ paddingBottom: "calc(22px + env(safe-area-inset-bottom))" }}
    >
      {left.map((item) => (
        <TabItem key={item.to} item={item} active={isActive(pathname, item)} />
      ))}

      <button
        type="button"
        onClick={() => openSearch()}
        className="flex w-[62px] shrink-0 flex-col items-center"
        aria-label="Search"
      >
        <span className="-mt-[22px] grid h-[54px] w-[54px] place-items-center rounded-[17px] bg-primary text-primary-foreground shadow-lg">
          <Search className="h-6 w-6" strokeWidth={2.5} />
        </span>
        <span className="mt-1 text-[10.5px] font-normal text-faint-foreground">Search</span>
      </button>

      {right.map((item) => (
        <TabItem key={item.to} item={item} active={isActive(pathname, item)} />
      ))}
    </nav>
  );
}

function TabItem({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      className="flex w-[62px] shrink-0 flex-col items-center gap-1 py-1"
    >
      <Icon className={`h-[17px] w-[17px] ${active ? "text-primary" : "text-[#7A7A82]"}`} />
      <span className={`text-[10.5px] ${active ? "font-semibold text-primary" : "font-normal text-[#7A7A82]"}`}>
        {item.label}
      </span>
    </Link>
  );
}
