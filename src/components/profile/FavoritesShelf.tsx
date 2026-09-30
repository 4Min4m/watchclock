import { Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { Star } from "lucide-react";
import { PosterImage } from "@/components/media/PosterImage";
import { showSlug } from "@/lib/types";
import type { FavoriteShow } from "@/lib/types";

export function FavoritesShelf({
  favorites, loading, isSelf,
}: { favorites: FavoriteShow[]; loading: boolean; isSelf: boolean }) {
  if (loading) {
    return (
      <div className="mt-8">
        <div className="mb-3 h-3 w-20 animate-pulse rounded bg-muted" />
        <div className="flex gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] w-28 shrink-0 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      </div>
    );
  }

  if (favorites.length === 0) {
    return isSelf ? (
      <div className="mt-8 rounded-2xl border border-dashed border-border/70 p-6 text-center text-sm text-muted-foreground">
        <Star className="mx-auto mb-2 h-5 w-5 text-primary" />
        Pin up to 5 favorite shows from any show page to build your shelf.
      </div>
    ) : null;
  }

  return (
    <div className="mt-8">
      <div className="mb-3 flex items-center gap-2 text-primary">
        <Star className="h-4 w-4" />
        <span className="text-xs font-semibold uppercase tracking-[0.18em]">Favorites</span>
        <span className="text-[11px] text-muted-foreground">{favorites.length}/5</span>
      </div>
      <div className="-mx-6 flex snap-x gap-4 overflow-x-auto px-6 pb-2 md:-mx-10 md:px-10">
        {favorites.map((f, i) => (
          <motion.div
            key={f.show_id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
            className="w-28 shrink-0 snap-start"
          >
            <Link
              to="/shows/$slug"
              params={{ slug: showSlug({ id: f.show_id, name: f.show_name }) }}
              className="block overflow-hidden rounded-xl border border-border bg-card transition-all hover:border-primary/40"
            >
              <PosterImage path={f.poster_path} alt={f.show_name} className="aspect-[2/3] w-full" />
              <div className="truncate p-2 text-[11px] font-medium">{f.show_name}</div>
            </Link>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
