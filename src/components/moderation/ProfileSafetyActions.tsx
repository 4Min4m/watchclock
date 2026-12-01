import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { ReportButton } from "@/components/moderation/ReportButton";
import { toast } from "sonner";

/**
 * Block / report on someone else's profile (audit M6). Blocking hides their comments and feed
 * cards from you, removes follows both ways, and stops them following you or commenting on your
 * feed cards (enforced in the database).
 */
export function ProfileSafetyActions({ viewerId, targetId, username }: { viewerId?: string; targetId: string; username: string }) {
  const qc = useQueryClient();
  const blocked = useQuery({
    enabled: !!viewerId,
    queryKey: ["blocked", viewerId, targetId],
    queryFn: async () => {
      const { data, error } = await supabase.from("user_blocks").select("blocked_id")
        .eq("blocker_id", viewerId!).eq("blocked_id", targetId).maybeSingle();
      if (error) throw error;
      return !!data;
    },
  });
  const toggle = useMutation({
    mutationFn: async (block: boolean) => {
      const { error } = block
        ? await supabase.from("user_blocks").insert({ blocker_id: viewerId!, blocked_id: targetId })
        : await supabase.from("user_blocks").delete().eq("blocker_id", viewerId!).eq("blocked_id", targetId);
      if (error) throw error;
      return block;
    },
    onSuccess: (block) => {
      toast.success(block ? `Blocked @${username}` : `Unblocked @${username}`);
      qc.invalidateQueries({ queryKey: ["blocked"] });
      qc.invalidateQueries({ queryKey: ["user-stats"] });
      qc.invalidateQueries({ queryKey: ["is-following"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  if (!viewerId || viewerId === targetId) return null;

  const isBlocked = blocked.data === true;
  return (
    <div className="mb-1 flex items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        disabled={toggle.isPending || blocked.isLoading}
        onClick={() => {
          if (isBlocked || window.confirm(`Block @${username}? You won't see their comments or activity, and they can't follow you.`)) {
            toggle.mutate(!isBlocked);
          }
        }}
      >
        <Ban className="mr-1.5 h-4 w-4" /> {isBlocked ? "Unblock" : "Block"}
      </Button>
      <ReportButton targetType="profile" targetId={targetId} label="Report"
                    className="rounded px-2 py-1 text-muted-foreground transition-colors hover:text-destructive" />
    </div>
  );
}
