import { Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { Sparkles } from "lucide-react";
import { PosterImage } from "@/components/media/PosterImage";
import { QuickActions } from "@/components/media/QuickActions";
import type { PersonalRecommendation } from "@/lib/types";
import { showSlug } from "@/lib/types";

export function RecommendationCard({
  rec,
  index,
}: {
  rec: PersonalRecommendation;
  index: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: Math.min(index * 0.04, 0.3) }}
      className="group relative overflow-hidden rounded-xl border border-border bg-card transition-all hover:border-primary/40"
    >
      <Link
        to="/shows/$slug"
        params={{ slug: showSlug({ id: rec.rec_show_id, name: rec.rec_show_name }) }}
      >
        <PosterImage
          path={rec.poster_path}
          alt={rec.rec_show_name}
          className="aspect-[2/3] w-full"
        />
      </Link>

      <QuickActions id={rec.rec_show_id} name={rec.rec_show_name} source="recommendation_card" />

      <div className="p-3">
        <div className="truncate text-sm font-medium">{rec.rec_show_name}</div>
        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-primary">
          <Sparkles className="h-3 w-3 shrink-0" />
          <span className="truncate">Because you liked {rec.source_show_name}</span>
        </div>
        <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
          {rec.reason}
        </p>
      </div>
    </motion.div>
  );
}
