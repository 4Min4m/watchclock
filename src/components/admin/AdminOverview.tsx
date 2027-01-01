import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow, parseISO } from "date-fns";
import { Activity, Database, Download, Flag, UserPlus, Users } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { showSlug } from "@/lib/types";
import { useFeedback, type AdminDashboard } from "@/lib/admin";
import { PosterImage } from "@/components/media/PosterImage";

/** The numbers that matter after launch: who signs up, who comes back, what they do. */
export function AdminOverview({ onOpenReports }: { onOpenReports: () => void }) {
  const messages = useFeedback().data?.open ?? 0;
  const q = useQuery({
    queryKey: ["admin-dashboard"],
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_dashboard");
      if (error) throw error;
      return data as unknown as AdminDashboard;
    },
  });

  if (q.isError) {
    return (
      <p className="rounded-2xl border border-destructive/40 p-5 text-sm text-destructive">
        Couldn't load the dashboard: {(q.error as Error).message}. If it says the function doesn't
        exist, run <span className="font-mono">supabase/sql/2026-12-29_admin_dashboard.sql</span> in
        the Supabase SQL editor.
      </p>
    );
  }
  const d = q.data;
  if (!d) return <div className="h-96 animate-pulse rounded-2xl bg-muted" />;

  const dbPct = Math.min(100, (d.database_mb / d.database_limit_mb) * 100);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi icon={<Users className="h-4 w-4" />} label="Users" value={d.users.total}
             note={`${d.users.imported} imported from TV Time`} />
        <Kpi icon={<UserPlus className="h-4 w-4" />} label="New this week" value={d.users.new_7d} accent
             note={`${d.users.new_24h} today · ${d.users.new_30d} in 30 days`} />
        <Kpi icon={<Activity className="h-4 w-4" />} label="Active this week" value={d.users.active_7d} accent
             note={`${d.users.active_24h} today · ${d.users.active_30d} in 30 days`} />
        <Kpi icon={<Download className="h-4 w-4" />} label="Imports this week" value={d.last_7d.imports_completed}
             note={d.last_7d.imports_failed ? `${d.last_7d.imports_failed} failed` : "none failed"}
             warn={d.last_7d.imports_failed > 0} />
      </div>

      <Card title="Last 30 days" hint="Sign-ups and active users per day (UTC)">
        <DailyChart daily={d.daily} />
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="This week">
          <Rows rows={[
            ["Episodes watched", d.last_7d.episodes_watched],
            ["Movies watched", d.last_7d.movies_watched],
            ["Added to watchlists", d.last_7d.watchlist_adds],
            ["Ratings", d.last_7d.ratings],
            ["Comments", d.last_7d.comments],
            ["Follows", d.last_7d.follows],
          ]} />
          <p className="mt-3 text-xs text-muted-foreground">Imported TV Time history isn't counted here.</p>
        </Card>

        <Card title="Most watched this week" hint="By number of people">
          {d.top_titles_7d.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing watched this week yet.</p>
          ) : (
            <ol className="space-y-2">
              {d.top_titles_7d.map((t) => (
                <li key={t.id}>
                  <Link to="/shows/$slug" params={{ slug: showSlug({ id: t.id, name: t.name }) }}
                        className="flex items-center gap-3 rounded-lg p-1 hover:bg-muted">
                    <PosterImage path={t.poster_path} alt={t.name} className="aspect-[2/3] h-12 w-8 rounded" />
                    <span className="min-w-0 flex-1 truncate text-sm">{t.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {t.people} {t.people === 1 ? "person" : "people"}
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card title="Newest users">
          {d.newest_users.length === 0 ? (
            <p className="text-sm text-muted-foreground">No users yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {d.newest_users.map((u) => (
                <li key={u.username} className="flex items-center gap-2 text-sm">
                  <Link to="/u/$username" params={{ username: u.username }} className="truncate hover:text-primary">
                    {u.display_name || u.username}
                  </Link>
                  {u.imported && (
                    <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] text-primary">imported</span>
                  )}
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                    {formatDistanceToNow(parseISO(u.created_at), { addSuffix: true })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="All time">
          <Rows rows={[
            ["Episodes logged", d.totals.episodes_logged],
            ["Movies logged", d.totals.movies_logged],
            ["Watchlist items", d.totals.watchlist_items],
            ["Ratings", d.totals.ratings],
            ["Comments", d.totals.comments],
            ["Follows", d.totals.follows],
            ["Catalog", `${d.totals.catalog_shows.toLocaleString()} shows · ${d.totals.catalog_movies.toLocaleString()} movies`],
          ]} />
        </Card>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Database className="h-4 w-4 text-primary" /> Database
            <span className="ml-auto text-muted-foreground">
              {d.database_mb} MB of {d.database_limit_mb} MB
            </span>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
            <div className={`h-full rounded-full ${d.database_mb >= 350 ? "bg-destructive" : "bg-primary"}`}
                 style={{ width: `${dbPct}%` }} />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Free plan limit. Plan the move to Supabase Pro at 350 MB.
          </p>
        </div>
        <button type="button" onClick={onOpenReports}
                className="flex items-center gap-3 rounded-2xl border border-border bg-card p-5 text-left transition-colors hover:border-primary/40">
          <Flag className={`h-4 w-4 ${d.open_reports || messages ? "text-destructive" : "text-primary"}`} />
          <span className="text-sm font-medium">
            {messages ? `${messages} open message${messages === 1 ? "" : "s"}` : "No open messages"}
            {" · "}
            {d.open_reports ? `${d.open_reports} open report${d.open_reports === 1 ? "" : "s"}` : "no open reports"}
          </span>
          <span className="ml-auto text-xs text-muted-foreground">
            {d.users.suspended} suspended · Moderation →
          </span>
        </button>
      </div>

      <p className="text-xs text-muted-foreground">
        Updated {formatDistanceToNow(parseISO(d.generated_at), { addSuffix: true })}; refreshes every minute.
        “Active” means watched, rated, commented, followed or changed a watchlist; importing a TV Time
        history doesn't count. Visits and where people come from are in PostHog.
      </p>
    </div>
  );
}

function Kpi({ icon, label, value, note, accent, warn }: {
  icon: React.ReactNode; label: string; value: number; note: string; accent?: boolean; warn?: boolean;
}) {
  return (
    <div className={`rounded-2xl border p-4 ${accent ? "border-primary/40 bg-primary/[0.04]" : "border-border bg-card"}`}>
      <div className={`mb-2 ${accent ? "text-primary" : "text-muted-foreground"}`}>{icon}</div>
      <div className="text-2xl font-semibold tracking-tight">{value.toLocaleString()}</div>
      <div className="mt-0.5 text-[11px] uppercase tracking-widest text-muted-foreground">{label}</div>
      <div className={`mt-1.5 text-xs ${warn ? "text-destructive" : "text-muted-foreground"}`}>{note}</div>
    </div>
  );
}

function Card({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="mb-4 flex items-baseline gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

function Rows({ rows }: { rows: Array<[string, number | string]> }) {
  return (
    <dl className="divide-y divide-border">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-center justify-between py-1.5 text-sm">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="font-medium tabular-nums">{typeof v === "number" ? v.toLocaleString() : v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Two bars per day: sign-ups (gold) and active users (grey). Plain divs; no chart library. */
function DailyChart({ daily }: { daily: AdminDashboard["daily"] }) {
  const max = Math.max(1, ...daily.map((x) => Math.max(x.signups, x.active)));
  const label = (day: string) =>
    new Date(day + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
  return (
    <div>
      <div className="flex h-36 items-end gap-[3px]" role="img"
           aria-label={`Sign-ups and active users per day, last 30 days. Highest day: ${max}.`}>
        {daily.map((x) => (
          <div key={x.day} className="group relative flex h-full flex-1 items-end gap-px"
               title={`${label(x.day)}: ${x.signups} sign-up${x.signups === 1 ? "" : "s"}, ${x.active} active`}>
            <div className="w-1/2 rounded-t-sm bg-primary" style={{ height: `${(x.signups / max) * 100}%`, minHeight: x.signups ? 2 : 0 }} />
            <div className="w-1/2 rounded-t-sm bg-muted-foreground/40" style={{ height: `${(x.active / max) * 100}%`, minHeight: x.active ? 2 : 0 }} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-muted-foreground">
        <span>{label(daily[0].day)}</span>
        <span className="flex gap-3">
          <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-sm bg-primary" />Sign-ups</span>
          <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-sm bg-muted-foreground/40" />Active</span>
        </span>
        <span>{label(daily[daily.length - 1].day)}</span>
      </div>
    </div>
  );
}
