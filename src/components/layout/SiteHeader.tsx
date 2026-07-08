import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { LayoutDashboard, LogOut, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";

const NAV = [
  { label: "Home", to: "/" as const },
  { label: "Discover", to: "/discover" as const },
  { label: "About", to: "/about" as const },
];

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  // useAuth exposes session AND a `loading` flag while the initial
  // getSession() resolves. During that window we want the header to render
  // NEITHER "Sign in / Get Started" NOR "Dashboard / Sign out" — otherwise
  // authed users see a flash of the guest CTAs on hard refresh. Reserving a
  // fixed-width slot until we know keeps the layout from jumping.
  const { user, signOut, loading: authLoading } = useAuth();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={cn(
        "sticky top-0 z-50 w-full transition-all duration-300",
        scrolled
          ? "border-b border-border/60 bg-background/70 backdrop-blur-xl"
          : "bg-transparent"
      )}
    >
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between px-4 md:px-8">
        {/* LOGO SLOT — swap SVG here */}
        <Link to="/" className="group flex items-center gap-3">
          <div
            id="LOGO_PLACEHOLDER"
            aria-label="LOGO_PLACEHOLDER"
            className="grid h-10 w-10 place-items-center rounded-xl border border-primary/40 bg-gradient-to-br from-primary/20 to-primary/5 text-[10px] font-semibold uppercase tracking-widest text-primary/80 transition-all group-hover:border-primary/70"
          >
            LOGO
          </div>
          <span className="hidden text-lg font-semibold tracking-tight sm:inline">
            Watch<span className="text-primary">'</span>Clock
          </span>
        </Link>

        <nav className="hidden items-center gap-1 md:flex">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="rounded-md px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
              activeProps={{ className: "text-foreground" }}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          {authLoading ? (
            // Reserve horizontal space during hydration to prevent layout
            // shift. Width matches the widest CTA combination on md+.
            <div className="hidden h-10 w-[168px] md:block" aria-hidden />
          ) : user ? (
            <>
              <Button
                asChild
                variant="ghost"
                size="sm"
                className="hidden h-10 rounded-full px-4 font-medium md:inline-flex"
              >
                <Link to="/dashboard">
                  <LayoutDashboard className="mr-1.5 h-4 w-4" />
                  Dashboard
                </Link>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => signOut()}
                className="hidden h-10 rounded-full px-4 font-medium md:inline-flex"
                aria-label="Sign out"
              >
                <LogOut className="mr-1.5 h-4 w-4" />
                Sign out
              </Button>
            </>
          ) : (
            <>
              <Link
                to="/login"
                className="hidden text-sm font-medium text-muted-foreground transition-colors hover:text-foreground md:inline"
              >
                Sign in
              </Link>
              <Button asChild size="sm" className="h-10 rounded-full px-5 font-medium amber-glow">
                <Link to="/login">Get Started</Link>
              </Button>
            </>
          )}
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="grid h-10 w-10 place-items-center rounded-md text-muted-foreground hover:text-foreground md:hidden"
            aria-label="Toggle menu"
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-border/60 bg-background/95 backdrop-blur-xl md:hidden">
          <nav className="mx-auto flex max-w-7xl flex-col px-4 py-3">
            {NAV.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setOpen(false)}
                className="rounded-md px-3 py-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {item.label}
              </Link>
            ))}
            {/* Auth CTA in the mobile drawer too, so the mobile UX matches. */}
            <div className="mt-2 border-t border-border/60 pt-3">
              {authLoading ? null : user ? (
                <>
                  <Link
                    to="/dashboard"
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-2 rounded-md px-3 py-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <LayoutDashboard className="h-4 w-4" />
                    Dashboard
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      signOut();
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-3 text-left text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </button>
                </>
              ) : (
                <>
                  <Link
                    to="/login"
                    onClick={() => setOpen(false)}
                    className="rounded-md px-3 py-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    Sign in
                  </Link>
                  <Link
                    to="/login"
                    onClick={() => setOpen(false)}
                    className="rounded-md px-3 py-3 text-sm font-semibold text-primary hover:bg-muted"
                  >
                    Get Started
                  </Link>
                </>
              )}
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}