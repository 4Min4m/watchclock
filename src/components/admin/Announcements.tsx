import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow, parseISO } from "date-fns";
import { Film, Megaphone, MessageCircle, Search, Trash2, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import type { GlobalPost } from "@/lib/admin";
import { Logo } from "@/components/brand/Logo";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";

const MAX = 500;

interface Title { id: number; name: string; type: "tv" | "movie"; poster_path: string | null }

/**
 * Write an announcement, see exactly how it will look, confirm, post. Below: everything already
 * posted, with delete. post_global_message / delete_global_message check platform_admins again.
 */
export function Announcements({ userCount }: { userCount?: number }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [title, setTitle] = useState<Title | null>(null);
  const [confirming, setConfirming] = useState(false);
  const trimmed = text.trim();
  const canPost = trimmed.length > 0 && trimmed.length <= MAX;

  const post = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("post_global_message", { p_text: trimmed, p_show_id: title?.id ?? null });
      if (error) throw error;
    },
    onSuccess: () => {
      setText("");
      setTitle(null);
      toast.success("Posted to everyone's feed");
      qc.invalidateQueries({ queryKey: ["admin-global-posts"] });
      qc.invalidateQueries({ queryKey: ["activity-feed"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-border bg-card p-6">
        <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
          <Megaphone className="h-4 w-4 text-primary" /> New announcement
        </h2>
        <p className="mb-4 text-sm text-muted-foreground">
          Appears in every user's Friends feed, from the WatchClock account. People can comment on it.
        </p>

        <Textarea
          value={text}
          maxLength={MAX}
          rows={4}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canPost) setConfirming(true);
          }}
          placeholder="What's new? e.g. “Calendar now shows exact air times in your time zone.”"
        />
        <div className="mt-1 text-right text-xs text-muted-foreground">
          <span className={trimmed.length > MAX - 50 ? "text-primary" : ""}>{trimmed.length}</span> / {MAX}
        </div>

        <div className="mt-2">
          {title ? (
            <div className="inline-flex items-center gap-2 rounded-full border border-border py-1 pl-3 pr-1 text-sm">
              <Film className="h-3.5 w-3.5 text-primary" />
              {title.name}
              <button type="button" aria-label="Remove title" onClick={() => setTitle(null)}
                      className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <TitlePicker onPick={setTitle} />
          )}
        </div>

        {canPost && (
          <div className="mt-5">
            <div className="mb-2 text-[11px] uppercase tracking-widest text-muted-foreground">Preview</div>
            <Preview text={trimmed} title={title} />
          </div>
        )}

        <div className="mt-5 flex items-center justify-end gap-3">
          <span className="hidden text-xs text-muted-foreground sm:inline">Ctrl/⌘ + Enter</span>
          <Button disabled={!canPost || post.isPending} onClick={() => setConfirming(true)}>
            {post.isPending ? "Posting…" : "Post to everyone"}
          </Button>
        </div>
      </section>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Post to {userCount ? `all ${userCount.toLocaleString()} users` : "everyone"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              It shows up in every feed right away. You can delete it later from the list below.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Preview text={trimmed} title={title} />
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={() => post.mutate()}>Post</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <PastPosts />
    </div>
  );
}

/** Looks like the real card in the feed (GlobalPostCard), without the comment button. */
function Preview({ text, title }: { text: string; title: Title | null }) {
  return (
    <div className="rounded-2xl border border-primary/30 bg-primary/[0.04] p-5">
      <div className="flex items-center gap-3">
        <div className="grid h-9 w-9 place-items-center rounded-full bg-background"><Logo className="h-6 w-6" /></div>
        <div>
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-semibold">WatchClock</span>
            <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-primary">Team</span>
          </div>
          <span className="text-[11px] text-muted-foreground">just now</span>
        </div>
      </div>
      <p className="mt-3 whitespace-pre-wrap break-words text-[15px] leading-relaxed">{text}</p>
      {title && (
        <div className="mt-3 flex items-center gap-3 rounded-xl border border-border bg-card p-2">
          <PosterImage path={title.poster_path} alt={title.name} className="aspect-[2/3] h-14 w-10 rounded" />
          <span className="text-sm font-medium">{title.name}</span>
        </div>
      )}
    </div>
  );
}

function TitlePicker({ onPick }: { onPick: (t: Title) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const term = q.trim();
  const results = useQuery({
    enabled: open && term.length >= 2,
    queryKey: ["admin-title-search", term],
    staleTime: 60_000,
    queryFn: async () => {
      const pattern = `%${term.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
      const { data, error } = await supabase
        .from("shows").select("id, name, type, poster_path").ilike("name", pattern)
        .order("name").limit(6);
      if (error) throw error;
      return (data ?? []) as Title[];
    },
  });

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
              className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-primary">
        <Film className="h-3.5 w-3.5" /> Attach a show or movie (optional)
      </button>
    );
  }
  return (
    <div className="max-w-md">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} className="pl-9"
               placeholder="Search the catalog…" onKeyDown={(e) => e.key === "Escape" && setOpen(false)} />
      </div>
      {term.length >= 2 && (
        <ul className="mt-1 overflow-hidden rounded-xl border border-border bg-popover">
          {results.isLoading && <li className="p-3 text-sm text-muted-foreground">Searching…</li>}
          {results.data?.length === 0 && (
            <li className="p-3 text-sm text-muted-foreground">Not in the catalog yet. Open its page once from search, then try again.</li>
          )}
          {results.data?.map((t) => (
            <li key={t.id}>
              <button type="button" onClick={() => { onPick(t); setOpen(false); setQ(""); }}
                      className="flex w-full items-center gap-3 p-2 text-left text-sm hover:bg-muted">
                <PosterImage path={t.poster_path} alt={t.name} className="aspect-[2/3] h-10 w-7 rounded" />
                <span className="flex-1 truncate">{t.name}</span>
                <span className="text-xs text-muted-foreground">{t.type === "movie" ? "Movie" : "TV"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PastPosts() {
  const qc = useQueryClient();
  const [toDelete, setToDelete] = useState<GlobalPost | null>(null);
  const posts = useQuery({
    queryKey: ["admin-global-posts"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_list_global_posts", { p_limit: 30 });
      if (error) throw error;
      return (data ?? []) as GlobalPost[];
    },
  });
  const del = useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.rpc("delete_global_message", { p_id: id });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Announcement deleted");
      qc.invalidateQueries({ queryKey: ["admin-global-posts"] });
      qc.invalidateQueries({ queryKey: ["activity-feed"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <section className="rounded-2xl border border-border bg-card p-6">
      <h2 className="mb-4 text-base font-semibold">Posted</h2>
      {posts.isLoading ? (
        <div className="h-20 animate-pulse rounded-xl bg-muted" />
      ) : posts.isError ? (
        <p className="text-sm text-destructive">{(posts.error as Error).message}</p>
      ) : !posts.data?.length ? (
        <p className="text-sm text-muted-foreground">Nothing posted yet.</p>
      ) : (
        <ul className="divide-y divide-border">
          {posts.data.map((p) => (
            <li key={p.id} className="flex gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="whitespace-pre-wrap break-words text-sm">{p.text}</p>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>{formatDistanceToNow(parseISO(p.created_at), { addSuffix: true })}</span>
                  {p.posted_by && <span>by {p.posted_by}</span>}
                  {p.show_name && <span className="flex items-center gap-1"><Film className="h-3 w-3" />{p.show_name}</span>}
                  <span className="flex items-center gap-1"><MessageCircle className="h-3 w-3" />{p.comments}</span>
                </div>
              </div>
              <Button variant="ghost" size="icon" aria-label="Delete announcement"
                      onClick={() => setToDelete(p)} disabled={del.isPending}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this announcement?</AlertDialogTitle>
            <AlertDialogDescription>
              It disappears from every feed{toDelete?.comments ? `, with its ${toDelete.comments} comment${toDelete.comments === 1 ? "" : "s"}` : ""}. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => toDelete && del.mutate(toDelete.id)}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
