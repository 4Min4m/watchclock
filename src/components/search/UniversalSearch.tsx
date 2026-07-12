import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Search, Tv, User as UserIcon, Globe } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { resolveAvatar } from "@/lib/avatars";
import { showSlug } from "@/lib/types";
import { toast } from "sonner";

interface SearchRow {
  kind: "profile" | "show";
  entity_id: string;
  title: string;
  subtitle: string;
  image_url: string | null;
  show_type: string | null;
}
interface TmdbRow {
  tmdb_id: number; name: string; year: string; poster_path: string | null;
}

/** Debounce a value by `ms` — prevents a query per keystroke. */
function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function UniversalSearch() {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const debounced = useDebounced(term, 250);
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);

  // Cmd/Ctrl+K to open — the industry-standard shortcut.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(true);
      }
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 30);
  }, [open]);

  const local = useQuery({
    enabled: open && debounced.trim().length >= 2,
    queryKey: ["universal-search", debounced],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("universal_search", {
        p_query: debounced.trim(), p_limit: 5,
      });
      if (error) throw error;
      return (data ?? []) as SearchRow[];
    },
  });

  const profiles = useMemo(
    () => (local.data ?? []).filter((r) => r.kind === "profile"), [local.data]);
  const shows = useMemo(
    () => (local.data ?? []).filter((r) => r.kind === "show"), [local.data]);

  // TMDB fallback fires only when local shows are thin — avoids hammering the
  // proxy on every query that our own catalog already answers well.
  const wantGlobal = open && debounced.trim().length >= 2 && shows.length < 3;
  const global = useQuery({
    enabled: wantGlobal,
    queryKey: ["tmdb-search", debounced],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/search-tmdb?q=${encodeURIComponent(debounced.trim())}`,
        { headers: { Authorization: `Bearer ${session?.access_token ?? ""}` } },
      );
      if (!res.ok) return [] as TmdbRow[];
      const json = await res.json();
      return (json.results ?? []) as TmdbRow[];
    },
  });

  const close = () => { setOpen(false); setTerm(""); };

  const goProfile = (username: string) => {
    close();
    navigate({ to: "/profile", search: { username } });
  };
  const goShow = (id: string, name: string) => {
    close();
    navigate({ to: "/shows/$slug", params: { slug: showSlug({ id: Number(id), name }) } });
  };

  // Adding a TMDB show creates a shell row; the enrichment worker fills it in.
  const addFromTmdb = async (r: TmdbRow) => {
    const { data, error } = await supabase.from("shows")
      .insert({ name: r.name, tmdb_id: r.tmdb_id, type: "tv", needs_enrichment: true })
      .select("id").single();
    if (error) { toast.error(error.message); return; }
    toast.success(`Added ${r.name} — details arriving shortly`);
    goShow(String(data.id), r.name);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-2 rounded-full border border-border bg-background/60 px-4 py-2 text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
      >
        <Search className="h-4 w-4" />
        <span className="hidden sm:inline">Search…</span>
        <kbd className="ml-2 hidden rounded border border-border px-1.5 py-0.5 text-[10px] md:inline">⌘K</kbd>
      </button>

      {open && (
        <div className="fixed inset-0 z-[100] flex items-start justify-center p-4 pt-[12vh]">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={close} />
          <div className="relative z-10 w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-card shadow-[var(--shadow-glow)]">
            <div className="flex items-center gap-3 border-b border-border px-4">
              <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
              <input
                ref={inputRef}
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                placeholder="Search shows and people…"
                className="w-full bg-transparent py-4 text-sm outline-none placeholder:text-muted-foreground"
              />
              {(local.isFetching || global.isFetching) && (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
              )}
            </div>

            <div className="max-h-[60vh] overflow-y-auto py-2">
              {debounced.trim().length < 2 ? (
                <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                  Type at least 2 characters to search.
                </p>
              ) : (
                <>
                  {profiles.length > 0 && (
                    <Section label="People" icon={<UserIcon className="h-3 w-3" />}>
                      {profiles.map((r) => {
                        const avatar = resolveAvatar(r.image_url);
                        const username = r.subtitle.replace(/^@/, "");
                        return (
                          <Row key={r.entity_id} onClick={() => goProfile(username)}>
                            {avatar ? (
                              <img src={avatar} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
                            ) : (
                              <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/15 text-[10px] font-bold text-primary">
                                {r.title.slice(0, 2).toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="truncate text-sm">{r.title}</div>
                              <div className="truncate text-[11px] text-muted-foreground">{r.subtitle}</div>
                            </div>
                          </Row>
                        );
                      })}
                    </Section>
                  )}

                  {shows.length > 0 && (
                    <Section label="Shows" icon={<Tv className="h-3 w-3" />}>
                      {shows.map((r) => (
                        <Row key={r.entity_id} onClick={() => goShow(r.entity_id, r.title)}>
                          <PosterThumb src={r.image_url} />
                          <div className="min-w-0">
                            <div className="truncate text-sm">{r.title}</div>
                            <div className="truncate text-[11px] text-muted-foreground">
                              {r.subtitle}{r.show_type === "movie" ? " · Movie" : ""}
                            </div>
                          </div>
                        </Row>
                      ))}
                    </Section>
                  )}

                  {wantGlobal && (global.data?.length ?? 0) > 0 && (
                    <Section label="More from TMDB" icon={<Globe className="h-3 w-3" />}>
                      {global.data!.map((r) => (
                        <Row key={r.tmdb_id} onClick={() => addFromTmdb(r)}>
                          <PosterThumb src={r.poster_path} />
                          <div className="min-w-0">
                            <div className="truncate text-sm">{r.name}</div>
                            <div className="truncate text-[11px] text-muted-foreground">
                              {r.year} · Add to catalog
                            </div>
                          </div>
                        </Row>
                      ))}
                    </Section>
                  )}

                  {!local.isFetching && profiles.length === 0 && shows.length === 0 &&
                   !global.isFetching && (global.data?.length ?? 0) === 0 && (
                    <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                      No results for “{debounced}”.
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Section({ label, icon, children }:
  { label: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mb-1">
      <div className="flex items-center gap-1.5 px-4 py-1.5 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
        {icon}{label}
      </div>
      {children}
    </div>
  );
}

function Row({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className="flex w-full items-center gap-3 px-4 py-2 text-left transition-colors hover:bg-[color:var(--surface-elevated)]">
      {children}
    </button>
  );
}

function PosterThumb({ src }: { src: string | null }) {
  return src ? (
    <img src={src} alt="" className="h-11 w-8 shrink-0 rounded object-cover" />
  ) : (
    <div className="h-11 w-8 shrink-0 rounded bg-muted" />
  );
}