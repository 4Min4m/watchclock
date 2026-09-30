import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Sparkles, Vote } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import type { EpisodeSocialData, ReactionType } from "@/lib/types";
import { REACTION_TYPES, REACTION_META } from "@/lib/types";
import { toast } from "sonner";

/** One RPC feeds both social widgets: tallies + my state in a single trip. */
function useEpisodeSocial(episodeId: number) {
  return useQuery({
    queryKey: ["episode-social", episodeId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_episode_social", {
        p_episode_id: episodeId,
      });
      if (error) throw error;
      return data as EpisodeSocialData;
    },
  });
}

export function ReactionBar({ episodeId }: { episodeId: number }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useEpisodeSocial(episodeId);

  const toggle = useMutation({
    mutationFn: async (reaction: ReactionType) => {
      if (!user) throw new Error("Sign in to react");
      // Toggle: delete first; if nothing was deleted, insert.
      const { data: deleted, error: delErr } = await supabase
        .from("episode_reactions")
        .delete()
        .eq("user_id", user.id)
        .eq("episode_id", episodeId)
        .eq("reaction", reaction)
        .select("reaction");
      if (delErr) throw delErr;
      if (deleted && deleted.length > 0) return;
      const { error: insErr } = await supabase
        .from("episode_reactions")
        .insert({ user_id: user.id, episode_id: episodeId, reaction });
      if (insErr && insErr.code !== "23505") throw insErr;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["episode-social", episodeId] }),
    onError: (e) => toast.error((e as Error).message),
  });

  const mine = new Set(q.data?.my_reactions ?? []);

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="mb-4 flex items-center gap-2 text-primary">
        <Sparkles className="h-4 w-4" />
        <span className="text-xs font-semibold uppercase tracking-widest">
          Reactions
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {REACTION_TYPES.map((reaction) => {
          const active = mine.has(reaction);
          const { emoji, label } = REACTION_META[reaction];
          return (
            <motion.button
              whileHover={{ scale: 1.08, y: -2 }}
              whileTap={{ scale: 0.9 }}
              key={reaction}
              type="button"
              aria-pressed={active}
              aria-label={label}
              onClick={() => toggle.mutate(reaction)}
              className={`flex items-center gap-2 rounded-full border px-3 py-2 text-sm transition-colors ${
                active
                  ? "border-primary/60 bg-primary/10"
                  : "border-border bg-background hover:border-primary/40"
              }`}
            >
              <span className="text-lg">{emoji}</span>
              <span
                className={`text-xs ${active ? "text-primary" : "text-muted-foreground"}`}
              >
                {q.data?.reactions?.[reaction] ?? 0}
              </span>
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}

export function CharacterPoll({ episodeId }: { episodeId: number }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useEpisodeSocial(episodeId);
  const [writeIn, setWriteIn] = useState("");

  const vote = useMutation({
    mutationFn: async (name: string) => {
      if (!user) throw new Error("Sign in to vote");
      const clean = name.trim().replace(/\s+/g, " ");
      if (!clean) return;
      // One vote per user per episode; voting again switches it.
      const { error } = await supabase.from("character_votes").upsert(
        { user_id: user.id, episode_id: episodeId, character_name: clean },
        { onConflict: "user_id,episode_id" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      setWriteIn("");
      qc.invalidateQueries({ queryKey: ["episode-social", episodeId] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const entries = q.data?.character_poll ?? [];
  const total = Math.max(1, q.data?.total_character_votes ?? 0);
  const myVote = q.data?.my_character_vote?.trim().toLowerCase() ?? null;

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="mb-4 flex items-center gap-2 text-primary">
        <Vote className="h-4 w-4" />
        <span className="text-xs font-semibold uppercase tracking-widest">
          Fan favorite
        </span>
      </div>
      <div className="space-y-3">
        {entries.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No votes yet — put someone on the board.
          </p>
        )}
        {entries.map((c) => {
          const pct = (c.votes / total) * 100;
          const active = c.name.trim().toLowerCase() === myVote;
          return (
            <button
              key={c.name}
              type="button"
              onClick={() => vote.mutate(c.name)}
              disabled={vote.isPending}
              className="relative block w-full overflow-hidden rounded-lg border border-border bg-background p-3 text-left transition-colors hover:border-primary/40"
            >
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${pct}%` }}
                transition={{ duration: 0.6, ease: "easeOut" }}
                className={`absolute inset-y-0 left-0 ${
                  active ? "bg-primary/25" : "bg-primary/10"
                }`}
              />
              <div className="relative flex items-center justify-between text-sm">
                <span className="font-medium">
                  {c.name}
                  {active && (
                    <span className="ml-2 text-[10px] uppercase tracking-wider text-primary">
                      your pick
                    </span>
                  )}
                </span>
                <span className="text-xs text-muted-foreground">
                  {c.votes} vote{c.votes === 1 ? "" : "s"}
                </span>
              </div>
            </button>
          );
        })}
      </div>
      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          vote.mutate(writeIn);
        }}
      >
        <input
          value={writeIn}
          onChange={(e) => setWriteIn(e.target.value)}
          maxLength={80}
          placeholder="Vote for someone else…"
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-primary/40"
        />
        <Button type="submit" size="sm" disabled={!writeIn.trim() || vote.isPending}>
          Vote
        </Button>
      </form>
    </div>
  );
}
