import { Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { PosterImage } from "./PosterImage";
import { QuickActions } from "./QuickActions";
import type { Show } from "@/lib/types";
import { showSlug } from "@/lib/types";

interface Props {
  show: Show;
  index?: number;
}

export function ShowCard({ show, index = 0 }: Props) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: Math.min(index * 0.03, 0.3) }}
      className="relative"
    >
      <Link
        to="/shows/$slug"
        params={{ slug: showSlug(show) }}
        className="group block"
      >
        <div className="overflow-hidden rounded-xl border border-border bg-card transition-all duration-300 hover:border-primary/40 hover:bg-[color:var(--surface-elevated)]">
          <PosterImage
            path={show.poster_path}
            alt={show.name}
            className="aspect-[2/3] w-full"
          />
          <div className="p-3">
            <div className="truncate text-sm font-medium text-foreground">
              {show.name}
            </div>
            <div className="mt-0.5 truncate text-xs text-muted-foreground">
              {show.first_air_date?.slice(0, 4) ?? "—"}
              {show.status ? ` · ${show.status}` : ""}
            </div>
          </div>
        </div>
      </Link>
      <QuickActions id={show.id} name={show.name} source="browse_card" />
    </motion.div>
  );
}