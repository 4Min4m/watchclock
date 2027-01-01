import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Flag, LogOut, Search, Settings, Shield, Upload, User } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { Wordmark } from "@/components/brand/Wordmark";
import { ReportProblem } from "@/components/moderation/ReportProblem";
import { useOwnProfile } from "@/components/profile/hooks";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIsAdmin } from "@/lib/admin";
import { useAuth } from "@/lib/auth";
import { resolveAvatar } from "@/lib/avatars";
import { useOpenSearch } from "@/components/layout/search-context";

/**
 * Main-column header. Phones: logo and account menu (everything the desktop rail has that the
 * bottom bar doesn't). Desktop: global search only. The TV/Movies toggle moved
 * into the headers of the pages it actually affects (Up next, Library,
 * Browse), and the "Log a watch" button was removed — it duplicated Up next.
 * On phones the centre tab of the bottom bar opens search.
 */
export function AppHeader() {
  const openSearch = useOpenSearch();
  return (
    <>
      <MobileTopBar />
      <header className="hidden items-center border-b border-border px-7 py-[14px] md:flex">
        <button
          type="button"
          onClick={() => openSearch()}
          className="flex h-10 w-full max-w-xl items-center gap-2.5 rounded-[10px] border border-border bg-card px-3.5 text-left text-[13px] text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
        >
          <Search className="h-4 w-4 shrink-0" />
          <span className="flex-1 truncate">Search shows, movies and people…</span>
          <kbd className="rounded border border-border px-1.5 py-0.5 font-mono-labels text-[10px]">⌘K</kbd>
        </button>
      </header>
    </>
  );
}

function MobileTopBar() {
  const { user, signOut } = useAuth();
  const { isAdmin } = useIsAdmin();
  const profile = useOwnProfile(user?.id);
  const [reporting, setReporting] = useState(false);

  const avatarSrc = resolveAvatar(profile.data?.avatar_url);
  const name = profile.data?.display_name?.trim() || profile.data?.username || "You";

  return (
    <header className="flex items-center justify-between border-b border-border px-4 py-2 md:hidden">
      <Link to="/dashboard" className="flex items-center gap-2">
        <Logo className="h-6 w-6" />
        <Wordmark className="text-[15px] font-bold tracking-tight" />
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Account menu"
          className="grid h-11 w-11 place-items-center rounded-full"
        >
          {avatarSrc ? (
            <img src={avatarSrc} alt="" className="h-8 w-8 rounded-full object-cover" />
          ) : (
            <span className="grid h-8 w-8 place-items-center rounded-full bg-surface-elevated text-[11px] font-bold">
              {name.slice(0, 2).toUpperCase()}
            </span>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56 [&_[role=menuitem]]:min-h-11 [&_[role=menuitem]]:gap-2.5">
          <DropdownMenuLabel className="truncate">{name}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild><Link to="/profile"><User /> Profile</Link></DropdownMenuItem>
          <DropdownMenuItem asChild><Link to="/settings"><Settings /> Settings</Link></DropdownMenuItem>
          <DropdownMenuItem asChild><Link to="/import"><Upload /> Import</Link></DropdownMenuItem>
          {isAdmin && (
            <DropdownMenuItem asChild><Link to="/admin"><Shield /> Admin</Link></DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setReporting(true)}><Flag /> Report a problem</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => signOut()}><LogOut /> Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ReportProblem open={reporting} onOpenChange={setReporting} />
    </header>
  );
}
