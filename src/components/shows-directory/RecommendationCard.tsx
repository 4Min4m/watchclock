import { Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Bookmark, Loader2, Sparkles } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PosterImage } from "@/components/media/PosterImage";
import type { PersonalRecommendation } from "@/lib/types";
import { showSlug } from "@/lib/types";
import { toast } from "sonner";
import { track } from "@/lib/analytics";

export function RecommendationCard({
  rec,
  index,
}: {
  rec: PersonalRecommendation;
  index: number;
}) {
  const { user } = useAuth();
  const qc = useQueryClient();

  const bookmark = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase.from("watchlist_items").upsert(
        { user_id: user.id, show_id: rec.rec_show_id, status: "plan_to_watch" },
        { onConflict: "user_id,show_id" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(`${rec.rec_show_name} added to watchlist`);
      track("watchlist_item_added", { source: "recommendation_card", status: "plan_to_watch" });
      // Dedupe is server-side, so refetching makes this card disappear and a
      // fresh suggestion slide in — a satisfying feedback loop.
      qc.invalidateQueries({ queryKey: ["personal-recs"] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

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

      <button
        type="button"
        onClick={() => bookmark.mutate()}
        disabled={bookmark.isPending}
        className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-background/80 text-muted-foreground opacity-100 backdrop-blur transition-all hover:bg-primary hover:text-primary-foreground md:opacity-0 md:group-hover:opacity-100"
        aria-label={`Add ${rec.rec_show_name} to watchlist`}
      >
        {bookmark.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Bookmark className="h-4 w-4" />
        )}
      </button>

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
