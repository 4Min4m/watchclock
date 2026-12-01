import { useState } from "react";
import { Flag } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "sonner";

export type ReportTarget = "episode_comment" | "activity_comment" | "profile";

const REASONS: Array<{ value: string; label: string }> = [
  { value: "spam", label: "Spam or advertising" },
  { value: "harassment", label: "Harassment or bullying" },
  { value: "hate", label: "Hate speech" },
  { value: "sexual", label: "Sexual content" },
  { value: "spoilers", label: "Unmarked spoilers" },
  { value: "other", label: "Something else" },
];

/** Report a comment or profile (audit M6). Reviewed by admins in /admin. */
export function ReportButton({
  targetType, targetId, label, className,
}: { targetType: ReportTarget; targetId: string | number; label?: string; className?: string }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("spam");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  async function submit() {
    setBusy(true);
    const { error } = await supabase.from("content_reports").insert({
      reporter_id: user!.id, target_type: targetType, target_id: String(targetId),
      reason, details: details.trim() || null,
    });
    setBusy(false);
    if (error && error.code !== "23505") {
      toast.error(error.message);
      return;
    }
    toast.success(error ? "You've already reported this — thanks." : "Thanks — we'll take a look.");
    setOpen(false);
    setDetails("");
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={label ?? "Report"}
          className={className ?? "rounded p-1 text-muted-foreground transition-colors hover:text-destructive"}
        >
          {label ? <span className="text-xs">{label}</span> : <Flag className="h-3.5 w-3.5" />}
        </button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Report {targetType === "profile" ? "this profile" : "this comment"}</DialogTitle>
          <DialogDescription>Reports are private. An admin will review it.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2" role="radiogroup" aria-label="Reason">
          {REASONS.map((r) => (
            <label key={r.value} className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="radio" name="report-reason" value={r.value} checked={reason === r.value}
                     onChange={() => setReason(r.value)} />
              {r.label}
            </label>
          ))}
        </div>
        <Textarea value={details} maxLength={500} onChange={(e) => setDetails(e.target.value)}
                  placeholder="Anything that helps (optional)" />
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy ? "Sending…" : "Send report"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
