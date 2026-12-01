// TMDB attribution (audit M10). TMDB's API terms require their logo plus the notice below wherever
// their data is shown, with the logo less prominent than our own — so it stays small. The logo file
// (public/tmdb-logo.svg) is TMDB's official "blue short" logo; don't recolour or alter it.
export const TMDB_NOTICE = "This product uses the TMDB API but is not endorsed or certified by TMDB.";

function TmdbLogo({ className }: { className: string }) {
  return (
    <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer" className="inline-flex shrink-0">
      <img src="/tmdb-logo.svg" alt="The Movie Database (TMDB)" className={className} />
    </a>
  );
}

/** Logo + full notice, plus the TVmaze credit (CC BY-SA): footers and Settings. */
export function TmdbAttribution({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-col gap-2 text-[11.5px] text-muted-foreground sm:flex-row sm:items-center sm:gap-3 ${className}`}>
      <TmdbLogo className="h-3 w-auto" />
      <p>
        {TMDB_NOTICE} Air times from{" "}
        <a href="https://www.tvmaze.com" target="_blank" rel="noreferrer" className="underline hover:text-foreground">
          TVmaze
        </a>
        .
      </p>
    </div>
  );
}

/** One-line version for the app's desktop sidebar. */
export function TmdbAttributionCompact() {
  return (
    <div className="flex items-center gap-2 px-2 text-[10.5px] text-faint-foreground" title={TMDB_NOTICE}>
      <span>Data</span>
      <TmdbLogo className="h-2.5 w-auto" />
      <span>·</span>
      <a href="https://www.tvmaze.com" target="_blank" rel="noreferrer" className="hover:text-foreground">TVmaze</a>
    </div>
  );
}
