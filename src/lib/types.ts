export interface Show {
  id: number | string;
  name: string;
  slug?: string | null;
  overview?: string | null;
  first_air_date?: string | null;
  status?: string | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: string[] | null;
  network?: string | null;
}

export interface Season {
  id: number | string;
  show_id: number | string;
  season_number: number;
  name?: string | null;
  overview?: string | null;
  poster_path?: string | null;
  episode_count?: number | null;
}

export interface Episode {
  id: number | string;
  show_id: number | string;
  season_id?: number | string | null;
  season_number: number;
  episode_number: number;
  name?: string | null;
  overview?: string | null;
  air_date?: string | null;
  runtime?: number | null;
  still_path?: string | null;
}

export function showSlug(show: Show): string {
  if (show.slug) return show.slug;
  return `${show.id}-${(show.name ?? "show")
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")}`;
}

export function parseShowSlug(slug: string): { id: string } {
  const idPart = slug.split("-")[0];
  return { id: idPart };
}