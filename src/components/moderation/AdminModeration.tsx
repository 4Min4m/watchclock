import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Flag, Megaphone, UserX } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";

/** Admin tools (audit M6). Every RPC re-checks platform_admins server-side; this is only the UI. */
export function AdminModeration() {
  return (
    <div className="mt-10 space-y-6">
      <Announcement />
      <ReportQueue />
      <Suspension />
    </div>
  );
}

function Panel({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-6">
      <h2 className="mb-4 flex items-center gap-2 text-base font-semibold">
        <span className="text-primary">{icon}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Announcement() {
  const [text, setText] = useState("");
  const qc = useQueryClient();
  const post = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("post_global_message", { p_text: text.trim() });
      if (error) throw error;
    },
    onSuccess: () => {
      setText("");
      toast.success("Announcement posted to everyone's feed");
      qc.invalidateQueries({ queryKey: ["feed"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <Panel icon={<Megaphone className="h-4 w-4" />} title="Post an announcement">
      <Textarea
        value={text}
        maxLength={500}
        onChange={(e) => setText(e.target.value)}
        placeholder="Shown to every user at the top of their feed, from the WatchClock account."
      />
      <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
        <span>{text.trim().length} / 500</span>
        <Button disabled={!text.trim() || post.isPending} onClick={() => post.mutate()}>
          {post.isPending ? "Posting…" : "Post to everyone"}
        </Button>
      </div>
    </Panel>
  );
}

interface ReportGroup {
  target_type: "episode_comment" | "activity_comment" | "profile";
  target_id: string;
  reports: number;
  last_reported: string;
  items: Array<{ reason: string; details: string | null; reporter: string; at: string }>;
  target: { content: string | null; deleted: boolean; author: string; author_id: string; author_suspended: boolean } | null;
}

const TARGET_LABEL: Record<ReportGroup["target_type"], string> = {
  episode_comment: "Episode comment",
  activity_comment: "Feed comment",
  profile: "Profile",
};

function ReportQueue() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin-reports"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_list_reports", { p_status: "open" });
      if (error) throw error;
      return (data ?? []) as ReportGroup[];
    },
  });
  const resolve = useMutation({
    mutationFn: async (v: { g: ReportGroup; action: "remove" | "dismiss" }) => {
      const { error } = await supabase.rpc("admin_resolve_report", {
        p_target_type: v.g.target_type, p_target_id: v.g.target_id, p_action: v.action,
      });
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      toast.success(v.action === "remove" ? "Removed" : "Dismissed");
      qc.invalidateQueries({ queryKey: ["admin-reports"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const groups = q.data ?? [];
  return (
    <Panel icon={<Flag className="h-4 w-4" />} title={`Reports${groups.length ? ` · ${groups.length} open` : ""}`}>
      {q.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">No open reports.</p>
      ) : (
        <ul className="space-y-4">
          {groups.map((g) => (
            <li key={`${g.target_type}:${g.target_id}`} className="rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {TARGET_LABEL[g.target_type]} by <strong className="text-foreground">@{g.target?.author ?? "?"}</strong>
                  {g.target?.author_suspended ? " (suspended)" : ""}
                </span>
                <span>
                  {g.reports} report{g.reports === 1 ? "" : "s"} · last {formatDistanceToNow(new Date(g.last_reported), { addSuffix: true })}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm">
                {g.target?.deleted ? <em className="text-muted-foreground">(already deleted)</em> : g.target?.content || <em className="text-muted-foreground">(empty)</em>}
              </p>
              <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                {g.items.map((it, i) => (
                  <li key={i}>
                    <span className="font-medium text-foreground">{it.reason}</span> — @{it.reporter}
                    {it.details ? `: ${it.details}` : ""}
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex justify-end gap-2">
                <Button variant="ghost" size="sm" disabled={resolve.isPending} onClick={() => resolve.mutate({ g, action: "dismiss" })}>
                  Dismiss
                </Button>
                <Button variant="destructive" size="sm" disabled={resolve.isPending} onClick={() => resolve.mutate({ g, action: "remove" })}>
                  {g.target_type === "profile" ? "Clear profile" : "Remove comment"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Suspension() {
  const [username, setUsername] = useState("");
  const [reason, setReason] = useState("");
  const set = useMutation({
    mutationFn: async (suspended: boolean) => {
      const { error } = await supabase.rpc("admin_set_suspension", {
        p_username: username.trim().replace(/^@/, ""), p_suspended: suspended, p_reason: reason.trim() || null,
      });
      if (error) throw error;
      return suspended;
    },
    onSuccess: (suspended) => toast.success(suspended ? "User suspended" : "Suspension lifted"),
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <Panel icon={<UserX className="h-4 w-4" />} title="Suspend a user">
      <p className="mb-3 text-sm text-muted-foreground">
        A suspended user can still sign in and see their library, but can't comment, follow or edit their profile.
      </p>
      <div className="grid gap-2 sm:grid-cols-[1fr_1.5fr]">
        <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="username" />
        <Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Reason (internal, optional)" />
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="outline" size="sm" disabled={!username.trim() || set.isPending} onClick={() => set.mutate(false)}>
          Lift suspension
        </Button>
        <Button variant="destructive" size="sm" disabled={!username.trim() || set.isPending} onClick={() => set.mutate(true)}>
          Suspend
        </Button>
      </div>
    </Panel>
  );
}
