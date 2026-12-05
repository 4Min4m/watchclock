import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, UserMinus, UserPlus } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { track } from "@/lib/analytics";

function useIsFollowing(viewerId?: string, targetId?: string, initialData?: boolean) {
  return useQuery({
    enabled: !!viewerId && !!targetId && viewerId !== targetId && initialData === undefined,
    queryKey: ["is-following", viewerId, targetId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("follows")
        .select("follower_id")
        .eq("follower_id", viewerId!)
        .eq("following_id", targetId!)
        .maybeSingle();
      if (error) throw error;
      return !!data;
    },
  });
}

export function FollowButton({
  viewerId, targetId, className, initialFollowing,
}: {
  viewerId?: string;
  targetId: string;
  className?: string;
  /** Skip the extra lookup when the caller already knows the answer — e.g.
   *  FollowListModal gets `is_followed_by_viewer` for free from the same
   *  RPC that fetched the list, so 30 rows shouldn't mean 30 more queries. */
  initialFollowing?: boolean;
}) {
  const qc = useQueryClient();
  const isFollowing = useIsFollowing(viewerId, targetId, initialFollowing);
  // Prefer live/cached query data (present once any fetch or post-toggle
  // cache write has happened); fall back to the caller-supplied seed value
  // before that.
  const following = isFollowing.data ?? initialFollowing ?? false;

  const toggle = useMutation({
    mutationFn: async () => {
      if (!viewerId) throw new Error("Sign in to follow");
      if (following) {
        const { error } = await supabase
          .from("follows").delete()
          .eq("follower_id", viewerId).eq("following_id", targetId);
        if (error) throw error;
      } else {
        // RLS enforces follower_id = auth.uid(); a forged edge is rejected.
        const { error } = await supabase
          .from("follows")
          .insert({ follower_id: viewerId, following_id: targetId });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      if (!following) track("user_followed", { source: "profile" });
      // Seed the query cache directly rather than just invalidating — if
      // this button started from `initialFollowing` (no query ever ran),
      // an invalidate alone wouldn't have anything to refetch into `following`.
      qc.setQueryData(["is-following", viewerId, targetId], !following);
      qc.invalidateQueries({ queryKey: ["user-stats", targetId] });
      qc.invalidateQueries({ queryKey: ["user-stats", viewerId] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  if (!viewerId) return null;

  return (
    <Button
      onClick={() => toggle.mutate()}
      disabled={toggle.isPending || (isFollowing.isLoading && initialFollowing === undefined)}
      variant={following ? "outline" : "default"}
      className={className}
    >
      {toggle.isPending ? (
        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
      ) : following ? (
        <UserMinus className="mr-1.5 h-4 w-4" />
      ) : (
        <UserPlus className="mr-1.5 h-4 w-4" />
      )}
      {following ? "Unfollow" : "Follow"}
    </Button>
  );
}
