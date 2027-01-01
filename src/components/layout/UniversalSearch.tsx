import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Compass, Globe, Loader2, Search, Tv, User as UserIcon } from "lucide-react";
import { loadFailed } from "@/lib/load-error";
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
  tmdb_id: number;
  /** Older search-tmdb deployments omit it; treat missing as "tv". */
  media_type?: "tv" | "movie";
  name: string;
  year: string;
  poster_path: string | null;
}

/** Debounce so we fire one query per pause, not one per keystroke. */
function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * The global search dialog. Controlled: mounted once in the _app layout and
 * opened via useOpenSearch() (desktop header, mobile centre tab, Browse page)
 * or ⌘K. Renders no trigger of its own.
 */
export function UniversalSearch({
  open,
  onOpenChange,
  initialTerm = "",
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initialTerm?: string;
}) {
  const setOpen = onOpenChange;
  const [term, setTerm] = useState("");
  const debounced = useDebounced(term, 250);
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  // The keydown listener is registered once; read `open` through a ref so the
  // ⌘K toggle never acts on a stale value.
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!openRef.current);
      }
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  useEffect(() => {
    if (!open) return;
    if (initialTerm) setTerm(initialTerm);
    setTimeout(() => inputRef.current?.focus(), 30);
  }, [open, initialTerm]);

  // Lock body scroll when open
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [open]);

  const ready = open && debounced.trim().length >= 2;

  // One RPC returns BOTH profiles and local shows — a single round trip.
  const local = useQuery({
    enabled: ready,
    queryKey: ["universal-search", debounced],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("universal_search", {
        p_query: debounced.trim(),
        p_limit: 5,
      });
      if (error) throw error;
      return (data ?? []) as SearchRow[];
    },
  });

  const profiles = useMemo(
    () => (local.data ?? []).filter((r) => r.kind === "profile"),
    [local.data],
  );
  const shows = useMemo(
    () => (local.data ?? []).filter((r) => r.kind === "show"),
    [local.data],
  );

  // TMDB runs in PARALLEL with the local search, always. It used to fire only
  // when the local catalog returned < 3 shows — with a large catalog almost
  // every query clears that bar on fuzzy matches, so brand-new titles were
  // never offered. search-tmdb already filters out titles we have, so the
  // two sections never duplicate. Debounce + the function's 30/min rate
  // limit bound the cost.
  const wantGlobal = ready;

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

  const goProfile = (subtitle: string) => {
    close();
    navigate({ to: "/profile", search: { username: subtitle.replace(/^@/, "") } });
  };

  const goShow = (id: string | number, name: string) => {
    close();
    navigate({ to: "/shows/$slug", params: { slug: showSlug({ id: Number(id), name }) } });
  };

  /** Adding a TMDB result creates a shell row; the enrichment cron fills in
   *  seasons/episodes within a minute. The (type, tmdb_id) unique index makes
   *  this idempotent — two users adding the same show can't duplicate it. */
const addFromTmdb = async (r: TmdbRow) => {
  // Direct .insert() is blocked by RLS — the catalog is read-only to users.
  // This RPC creates a constrained shell on their behalf and is idempotent.
  const { data, error } = await supabase.rpc("add_show_from_tmdb", {
    p_tmdb_id: r.tmdb_id,
    p_name: r.name,
    p_type: r.media_type ?? "tv",
  });
  if (error) {
    toast.error(error.message);
    return;
  }
  toast.success(`Added ${r.name} — details arriving shortly`);
  goShow(String(data), r.name);
};

  const goBrowse = () => {
    close();
    navigate({ to: "/shows" });
  };

  const nothingFound =
    ready && !local.isFetching && !global.isFetching &&
    profiles.length === 0 && shows.length === 0 && (global.data?.length ?? 0) === 0;

  return (
    <>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-[200] flex items-start justify-center p-4 pt-[6vh] sm:pt-[12vh]">
            <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={close} />

            <div className="relative z-10 w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-card">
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
                {!ready ? (
                  <div className="px-4 py-6 text-center">
                    <p className="text-sm text-muted-foreground">
                      Type at least 2 characters to search.
                    </p>
                    <button
                      type="button"
                      onClick={goBrowse}
                      className="mx-auto mt-4 flex items-center gap-2 rounded-[10px] border border-border px-3.5 py-2 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <Compass className="h-4 w-4" />
                      Or browse the catalog
                    </button>
                  </div>
                ) : (
                  <>
                    {profiles.length > 0 && (
                      <Section label="People" icon={<UserIcon className="h-3 w-3" />}>
                        {profiles.map((r) => {
                          const avatar = resolveAvatar(r.image_url);
                          return (
                            <Row key={r.entity_id} onClick={() => goProfile(r.subtitle)}>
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
                                {r.subtitle}
                                {r.show_type === "movie" ? " · Movie" : ""}
                              </div>
                            </div>
                          </Row>
                        ))}
                      </Section>
                    )}

                    {wantGlobal && (global.data?.length ?? 0) > 0 && (
                      <Section label="More from TMDB" icon={<Globe className="h-3 w-3" />}>
                        {global.data!.map((r) => (
                          <Row key={`${r.media_type ?? "tv"}:${r.tmdb_id}`} onClick={() => addFromTmdb(r)}>
                            <PosterThumb src={r.poster_path} />
                            <div className="min-w-0">
                              <div className="truncate text-sm">{r.name}</div>
                              <div className="truncate text-[11px] text-muted-foreground">
                                {r.media_type === "movie" ? "Movie" : "Series"}
                                {r.year ? ` · ${r.year}` : ""} · Add to catalog
                              </div>
                            </div>
                          </Row>
                        ))}
                      </Section>
                    )}

                    {nothingFound && (
                      <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                        {loadFailed(local) ? "Search isn't working right now. Please try again in a moment." : <>No results for “{debounced}”.</>}
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function Section({
  label, icon, children,
}: { label: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mb-1">
      <div className="flex items-center gap-1.5 px-4 py-1.5 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
        {icon}
        {label}
      </div>
      {children}
    </div>
  );
}

function Row({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[color:var(--surface-elevated)] active:bg-[color:var(--surface-elevated)]"
    >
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