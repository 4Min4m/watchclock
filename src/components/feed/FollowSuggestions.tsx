import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { resolveAvatar } from "@/lib/avatars";
import type { FollowSuggestion } from "@/lib/types";
import { toast } from "sonner";
import { track } from "@/lib/analytics";

export function FollowSuggestions() {
  const { user } = useAuth();
  const qc = useQueryClient();

  const q = useQuery({
    enabled: !!user?.id,
    queryKey: ["follow-suggestions", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_follow_suggestions", { p_limit: 5 });
      if (error) throw error;
      return (data ?? []) as FollowSuggestion[];
    },
  });

  const follow = useMutation({
    mutationFn: async (targetId: string) => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase
        .from("follows")
        .insert({ follower_id: user.id, following_id: targetId });
      if (error) throw error;
    },
    onSuccess: () => {
      track("user_followed", { source: "suggestions" });
      toast.success("Following");
      // Refetch removes them from suggestions and their activity appears in
      // the feed — an immediately visible payoff for the click.
      qc.invalidateQueries({ queryKey: ["follow-suggestions"] });
      qc.invalidateQueries({ queryKey: ["activity-feed"] });
      qc.invalidateQueries({ queryKey: ["user-stats"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  if (!q.data?.length) return null;

  return (
    <div className="mb-4 rounded-2xl border border-border bg-card p-5">
      <div className="mb-4 flex items-center gap-2 text-primary">
        <Users className="h-4 w-4" />
        <span className="text-xs font-semibold uppercase tracking-[0.18em]">
          People to follow
        </span>
      </div>
      <div className="space-y-3">
        {q.data.map((s) => {
          const avatar = resolveAvatar(s.avatar_url);
          return (
            <div key={s.user_id} className="flex items-center gap-2.5">
              <Link to="/profile" search={{ username: s.username }} className="shrink-0">
                {avatar ? (
                  <img src={avatar} alt="" className="h-8 w-8 rounded-full object-cover" />
                ) : (
                  <div className="grid h-8 w-8 place-items-center rounded-full bg-primary/15 text-[10px] font-bold text-primary">
                    {s.display_name.slice(0, 2).toUpperCase()}
                  </div>
                )}
              </Link>
              <div className="min-w-0 flex-1">
                <Link
                  to="/profile"
                  search={{ username: s.username }}
                  className="block truncate text-xs font-medium hover:text-primary"
                >
                  {s.display_name}
                </Link>
                <div className="truncate text-[10px] text-muted-foreground">
                  {s.sample_show ? (
                    <>
                      Both watch {s.sample_show}
                      {s.shared_shows > 1 && ` +${s.shared_shows - 1}`}
                    </>
                  ) : (
                    s.stat_episodes > 0
                      ? `${s.stat_episodes.toLocaleString("en")} episode${s.stat_episodes === 1 ? "" : "s"} watched`
                      : "Tracks movies"
                  )}
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="h-7 shrink-0 px-2 text-[11px]"
                disabled={follow.isPending}
                onClick={() => follow.mutate(s.user_id)}
              >
                Follow
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
