import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Trash2 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { loadFailed } from "@/lib/load-error";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { CommentRow } from "@/lib/types";
import { COMMENT_MAX_LENGTH, COMMENTS_PAGE_SIZE } from "@/lib/types";
import { toast } from "sonner";
import { ReportButton } from "@/components/moderation/ReportButton";

export function CommentThread({ episodeId }: { episodeId: number }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [pages, setPages] = useState(1);

  const q = useQuery({
    queryKey: ["comments", episodeId, pages],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_episode_comments", {
        p_episode_id: episodeId,
        p_limit: COMMENTS_PAGE_SIZE * pages,
        p_offset: 0,
      });
      if (error) throw error;
      return (data ?? []) as CommentRow[];
    },
    placeholderData: (prev) => prev,
  });

  const post = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Sign in to comment");
      const content = text.trim();
      if (!content) return;
      if (content.length > COMMENT_MAX_LENGTH) {
        throw new Error(`Comments are limited to ${COMMENT_MAX_LENGTH} characters`);
      }
      const { error } = await supabase.from("episode_comments").insert({
        user_id: user.id,
        episode_id: episodeId,
        content,
      });
      if (error) throw error;
      setText("");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["comments", episodeId] }),
    onError: (e) => toast.error((e as Error).message),
  });

  /** Soft delete: threads keep their shape; RLS restricts to own rows. */
  const remove = useMutation({
    mutationFn: async (commentId: string) => {
      const { error } = await supabase
        .from("episode_comments")
        .update({ content: "", deleted_at: new Date().toISOString() })
        .eq("id", commentId)
        .eq("user_id", user!.id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["comments", episodeId] }),
    onError: (e) => toast.error((e as Error).message),
  });

  const comments = q.data ?? [];
  const total = comments[0]?.total_toplevel ?? 0;

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2 text-primary">
          <MessageCircle className="h-4 w-4" />
          <span className="text-xs font-semibold uppercase tracking-widest">
            Discussion
          </span>
        </div>
        <span className="text-xs text-muted-foreground">
          {total} comment{total === 1 ? "" : "s"}
        </span>
      </div>
      <div className="mb-6 flex gap-3">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-bold text-primary">
          {(user?.email ?? "?").slice(0, 2).toUpperCase()}
        </div>
        <div className="flex-1 space-y-2">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Share your take on this episode…"
            maxLength={COMMENT_MAX_LENGTH}
            className="min-h-[80px] resize-none bg-background/50"
          />
          <div className="flex justify-end">
            <Button
              size="sm"
              onClick={() => post.mutate()}
              disabled={!text.trim() || post.isPending}
            >
              Post
            </Button>
          </div>
        </div>
      </div>
      <div className="space-y-4">
        {comments.length ? (
          comments.map((c) => {
            const removed = c.deleted_at !== null;
            return (
              <div key={c.id} className="flex gap-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted text-xs font-bold uppercase">
                  {c.author_name.slice(0, 2)}
                </div>
                <div className="min-w-0 flex-1 rounded-xl bg-background/50 p-3">
                  <div className="mb-1 flex items-center gap-2 text-xs">
                    <span className="font-medium text-foreground">{c.author_name}</span>
                    <span className="text-muted-foreground">
                      {formatDistanceToNow(new Date(c.created_at), { addSuffix: true })}
                    </span>
                    {!removed && user?.id === c.user_id && (
                      <button
                        type="button"
                        onClick={() => remove.mutate(c.id)}
                        className="ml-auto rounded p-1 text-muted-foreground transition-colors hover:text-destructive"
                        aria-label="Delete your comment"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {!removed && user && user.id !== c.user_id && (
                      <span className="ml-auto">
                        <ReportButton targetType="episode_comment" targetId={c.id} />
                      </span>
                    )}
                  </div>
                  {removed ? (
                    <p className="text-sm italic text-muted-foreground">
                      Comment removed
                    </p>
                  ) : (
                    <p className="whitespace-pre-wrap break-words text-sm text-foreground/90">
                      {c.content}
                    </p>
                  )}
                </div>
              </div>
            );
          })
        ) : (
          <div className="text-center text-sm text-muted-foreground">
            {loadFailed(q) ? "Couldn't load comments right now." : "No comments yet — be the first."}
          </div>
        )}
        {comments.length < total && (
          <div className="flex justify-center">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPages((p) => p + 1)}
              disabled={q.isFetching}
            >
              Load {Math.min(COMMENTS_PAGE_SIZE, total - comments.length)} more
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
