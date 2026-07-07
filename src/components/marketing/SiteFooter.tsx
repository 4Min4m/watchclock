import { Link } from "@tanstack/react-router";

export function SiteFooter() {
  return (
    <footer className="border-t border-border/60 bg-background">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-10 text-sm text-muted-foreground md:flex-row md:items-center md:justify-between md:px-8">
        <div className="flex items-center gap-3">
          <div
            id="LOGO_PLACEHOLDER"
            aria-label="LOGO_PLACEHOLDER"
            className="grid h-8 w-8 place-items-center rounded-lg border border-primary/40 bg-primary/10 text-[9px] font-semibold uppercase tracking-widest text-primary/80"
          >
            LOGO
          </div>
          <span>
            © {new Date().getFullYear()} Watch<span className="text-primary">'</span>Clock. Built for TV lovers.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-6">
          <Link to="/about" className="hover:text-foreground">About</Link>
          <Link to="/discover" className="hover:text-foreground">Discover</Link>
          <Link to="/login" className="hover:text-foreground">Sign in</Link>
        </div>
      </div>
    </footer>
  );
}