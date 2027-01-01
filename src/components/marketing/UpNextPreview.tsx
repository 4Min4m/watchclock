import { useState } from "react";
import { Check, Play } from "lucide-react";
import { useTrending, type TrendingItem } from "@/lib/trending";

/**
 * Up Next on the landing page, with this week's popular shows and their real posters (TMDB, the
 * same data as /discover; the footer carries the attribution). Laid out like the dashboard's
 * UpNextCard, and "Watched" works, so visitors can try the one thing the app is about. Progress
 * is made up, so it stays at "season 1" and never claims an episode count or an air time.
 */
const START = [3, 6, 2]; // next episode per row
const SEASON = 10; // only for the length of the bar

const small = (url: string) => url.replace("/t/p/w500/", "/t/p/w185/");

export function UpNextPreview({ className = "" }: { className?: string }) {
  const { data, isLoading } = useTrending();
  const shows = (data ?? []).filter((t) => t.type === "tv").slice(0, START.length);
  const rest = (data ?? []).filter((t) => !shows.includes(t)).slice(0, 5);

  // Trending unavailable: no box at all is better than one full of placeholders.
  if (!isLoading && shows.length === 0) return null;

  return (
    <div className={className}>
      <div className="overflow-hidden rounded-3xl border border-border-strong bg-surface shadow-[0_30px_80px_-20px_rgba(0,0,0,0.7)]">
        <div className="flex items-center gap-2 px-5 pb-1 pt-5">
          <Play className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 className="text-base font-semibold">Up next</h2>
        </div>

        <div className="px-5">
          {isLoading
            ? START.map((_, i) => <SkeletonRow key={i} />)
            : shows.map((s, i) => <Row key={s.tmdb_id} show={s} start={START[i]} />)}
        </div>

        {rest.length > 0 && (
          <div className="border-t border-border bg-background/40 px-5 py-4">
            <div className="text-xs text-muted-foreground">Also popular this week</div>
            <div className="mt-3 grid grid-cols-5 gap-2">
              {rest.map((t) => (
                <img
                  key={t.tmdb_id}
                  src={small(t.poster_path)}
                  alt={t.name}
                  title={t.name}
                  loading="lazy"
                  className="aspect-[2/3] w-full rounded-lg bg-muted object-cover"
                />
              ))}
            </div>
          </div>
        )}
      </div>
      {!isLoading && (
        <p className="mt-3 text-center text-xs text-muted-foreground">Try it: mark an episode as watched.</p>
      )}
    </div>
  );
}

function Row({ show, start }: { show: TrendingItem; start: number }) {
  const [episode, setEpisode] = useState(start);
  const done = episode > SEASON;
  const code = `S01·E${String(Math.min(episode, SEASON)).padStart(2, "0")}`;
  return (
    <div className="flex items-center gap-4 border-b border-border-hairline py-3.5 last:border-0">
      <img
        src={small(show.poster_path)}
        alt=""
        className="h-[84px] w-14 shrink-0 rounded-lg bg-muted object-cover"
      />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-semibold">{show.name}</div>
        <div className="mt-0.5 text-[13px] text-muted-foreground" aria-live="polite">
          {done ? "All caught up" : <span className="font-mono-labels">{code}</span>}
        </div>
        <div className="mt-2.5 h-[3px] overflow-hidden rounded-full bg-progress-track">
          <div
            className="h-full rounded-full bg-progress-fill transition-[width] duration-300"
            style={{ width: `${((episode - 1) / SEASON) * 100}%` }}
          />
        </div>
      </div>
      <button
        type="button"
        onClick={() => setEpisode(done ? 1 : episode + 1)}
        aria-label={done ? `Start ${show.name} again` : `Mark ${show.name} ${code} watched`}
        className="flex h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-primary px-3 text-[13px] font-semibold text-primary transition-colors hover:bg-primary/10"
      >
        {!done && <Check className="h-4 w-4" aria-hidden="true" />}
        {done ? "Again" : "Watched"}
      </button>
    </div>
  );
}

function SkeletonRow() {
  return (
    <div className="flex animate-pulse items-center gap-4 border-b border-border-hairline py-3.5 last:border-0">
      <div className="h-[84px] w-14 shrink-0 rounded-lg bg-muted" />
      <div className="flex-1 space-y-2.5">
        <div className="h-3.5 w-32 rounded bg-muted" />
        <div className="h-3 w-16 rounded bg-muted" />
      </div>
    </div>
  );
}
