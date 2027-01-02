import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Flag, Inbox, UserX } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { useFeedback } from "@/lib/admin";
import { supabase } from "@/lib/supabase";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

/** Moderation tools (audit M6): messages from users, reports and suspensions. Every RPC re-checks platform_admins
 *  server-side; this is only the UI. Announcements moved to components/admin/Announcements. */
export function AdminModeration() {
  return (
    <div className="space-y-6">
      <MessageInbox />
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

/** "Report a problem" messages (components/moderation/ReportProblem). */
function MessageInbox() {
  const qc = useQueryClient();
  const [resolved, setResolved] = useState(false);
  const q = useFeedback(resolved);
  const set = useMutation({
    mutationFn: async (v: { id: number; resolved: boolean }) => {
      const { error } = await supabase.rpc("admin_resolve_feedback", { p_id: v.id, p_resolved: v.resolved });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-feedback"] }),
    onError: (e) => toast.error((e as Error).message),
  });

  const items = q.data?.items ?? [];
  const open = q.data?.open ?? 0;
  return (
    <Panel icon={<Inbox className="h-4 w-4" />} title={`Messages from users${open ? ` · ${open} open` : ""}`}>
      <div className="mb-4 flex gap-2">
        {[false, true].map((r) => (
          <Button key={String(r)} size="sm" variant={resolved === r ? "secondary" : "ghost"}
                  aria-pressed={resolved === r} onClick={() => setResolved(r)}>
            {r ? "Resolved" : "Open"}
          </Button>
        ))}
      </div>
      {q.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : q.isError ? (
        <p className="text-sm text-destructive">Couldn't load messages: {(q.error as Error).message}</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{resolved ? "Nothing resolved yet." : "No open messages."}</p>
      ) : (
        <ul className="space-y-4">
          {items.map((m) => (
            <li key={m.id} className="rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                {m.username ? (
                  <Link to="/u/$username" params={{ username: m.username }} className="font-semibold text-foreground hover:text-primary">
                    @{m.username}
                  </Link>
                ) : (
                  <span>No username yet</span>
                )}
                <span>{formatDistanceToNow(new Date(m.created_at), { addSuffix: true })}</span>
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm">{m.message}</p>
              <p className="mt-2 break-words text-xs text-muted-foreground">
                {m.page && <>Sent from {m.page}<br /></>}
                {m.user_agent}
              </p>
              <div className="mt-3 flex justify-end">
                <Button variant="outline" size="sm" disabled={set.isPending}
                        onClick={() => set.mutate({ id: m.id, resolved: !resolved })}>
                  {resolved ? "Reopen" : "Mark resolved"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {items.length >= 100 && (
        <p className="mt-4 text-xs text-muted-foreground">Showing the newest 100.</p>
      )}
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

  const [toRemove, setToRemove] = useState<ReportGroup | null>(null);
  const isProfile = toRemove?.target_type === "profile";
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
                <Button variant="destructive" size="sm" disabled={resolve.isPending} onClick={() => setToRemove(g)}>
                  {g.target_type === "profile" ? "Clear profile" : "Remove comment"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <AlertDialog open={!!toRemove} onOpenChange={(o) => !o && setToRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {isProfile ? `Clear @${toRemove?.target?.author ?? "?"}'s profile?` : "Remove this comment?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {isProfile
                ? "This erases their display name, bio and picture. Their username, library and account stay. They aren't told. This can't be undone."
                : "The text is erased for everyone. The writer isn't told. This can't be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => toRemove && resolve.mutate({ g: toRemove, action: "remove" })}>
              {isProfile ? "Clear profile" : "Remove comment"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
