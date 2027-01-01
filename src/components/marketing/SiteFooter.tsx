import { Link } from "@tanstack/react-router";
import { ReportProblem } from "@/components/moderation/ReportProblem";
import { Wordmark } from "@/components/brand/Wordmark";
import { Logo } from "@/components/brand/Logo";
import { TmdbAttribution } from "@/components/brand/TmdbAttribution";

export function SiteFooter() {
  return (
    <footer className="border-t border-border/60 bg-background">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-10 text-sm text-muted-foreground md:flex-row md:items-center md:justify-between md:px-8">
        <div className="flex items-center gap-3">
          <Logo className="h-7 w-7" />
          <span>
            © {new Date().getFullYear()} <Wordmark />. Built for TV lovers.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-6">
          <Link to="/about" className="hover:text-foreground">About</Link>
          <Link to="/discover" className="hover:text-foreground">Discover</Link>
          <Link to="/tv-show-tracker" className="hover:text-foreground">TV &amp; movie tracker</Link>
          <Link to="/login" className="hover:text-foreground">Sign in</Link>
          <Link to="/privacy" className="hover:text-foreground">Privacy</Link>
          <Link to="/terms" className="hover:text-foreground">Terms</Link>
          <ReportProblem>
            <button type="button" className="hover:text-foreground">Report a problem</button>
          </ReportProblem>
        </div>
      </div>
      <div className="mx-auto w-full max-w-7xl px-4 pb-8 md:px-8">
        <TmdbAttribution />
      </div>
    </footer>
  );
}
