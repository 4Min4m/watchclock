import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Star, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { toast } from "sonner";
import { track } from "@/lib/analytics";

/**
 * The user's own show-level rating (episode_id IS NULL — see the
 * `NULLS NOT DISTINCT` unique constraint on `ratings(user_id, show_id,
 * episode_id)` in the TV Time importer). Works identically for TV shows and
 * movies: a movie has no episodes, so it only ever gets the show-level row.
 */
function useMyRating(showId: number, userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["my-rating", showId, userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ratings")
        .select("rating")
        .eq("user_id", userId!)
        .eq("show_id", showId)
        .is("episode_id", null)
        .maybeSingle();
      if (error) throw error;
      return (data?.rating as number | undefined) ?? null;
    },
  });
}

export function RatingControl({ showId }: { showId: number }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const myRating = useMyRating(showId, user?.id);
  const [hover, setHover] = useState<number | null>(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["my-rating", showId] });
    // The activity feed and stats already know how to render/aggregate a
    // rating (see ActivityCard's "rated_show" case) — they just need a
    // refetch once one changes.
    qc.invalidateQueries({ queryKey: ["activity-feed"] });
    qc.invalidateQueries({ queryKey: ["user-stats"] });
  };

  const setRating = useMutation({
    mutationFn: async (rating: number) => {
      if (!user) throw new Error("Sign in to rate");
      const { error } = await supabase.from("ratings").upsert(
        {
          user_id: user.id,
          show_id: showId,
          episode_id: null,
          rating,
          rated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,show_id,episode_id" },
      );
      if (error) throw error;
    },
    onSuccess: (_data, rating) => {
      toast.success("Rating saved");
      track("rating_submitted", { show_id: showId, rating });
      invalidate();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const clearRating = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase
        .from("ratings")
        .delete()
        .eq("user_id", user.id)
        .eq("show_id", showId)
        .is("episode_id", null);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Rating removed");
      invalidate();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  if (!user) return null;

  const current = myRating.data ?? 0;
  const display = hover ?? current;
  const busy = setRating.isPending || clearRating.isPending;

  // Half-star precision on a 0–10 scale: each of the 5 stars is worth 2
  // points, left half = odd, right half = even. Matches the 0–10 scale
  // ratings already come in at from the TV Time import.
  const pointFromClick = (starIndex: number, e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const leftHalf = e.clientX - rect.left < rect.width / 2;
    return starIndex * 2 + (leftHalf ? 1 : 2);
  };

  return (
    <div className="flex items-center gap-2">
      <div
        className="flex items-center gap-0.5"
        onMouseLeave={() => setHover(null)}
      >
        {[0, 1, 2, 3, 4].map((i) => {
          const fillPct = Math.max(0, Math.min(1, (display - i * 2) / 2)) * 100;
          return (
            <button
              key={i}
              type="button"
              disabled={busy}
              className="relative h-6 w-6 shrink-0 disabled:opacity-60"
              onMouseMove={(e) => setHover(pointFromClick(i, e))}
              onClick={(e) => setRating.mutate(pointFromClick(i, e))}
              aria-label={`Rate ${i * 2 + 1} or ${i * 2 + 2} out of 10`}
            >
              <Star className="absolute inset-0 h-6 w-6 text-muted-foreground/40" />
              <div
                className="absolute inset-0 overflow-hidden"
                style={{ width: `${fillPct}%` }}
              >
                <Star className="h-6 w-6 fill-primary text-primary" />
              </div>
            </button>
          );
        })}
      </div>

      {current > 0 && (
        <>
          <span className="text-sm font-medium text-muted-foreground">
            {current}/10
          </span>
          <button
            type="button"
            onClick={() => clearRating.mutate()}
            disabled={busy}
            aria-label="Remove rating"
            className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-60"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </>
      )}
    </div>
  );
}
