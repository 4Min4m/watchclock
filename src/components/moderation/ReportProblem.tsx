import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";

const CONTACT_EMAIL = "watchclockapp@gmail.com";
const MAX = 2000;

/**
 * "Report a problem": a message to the admins, read in /admin -> Moderation. Wraps any button.
 * Uses no app context (auth, query client, toasts): the error screen renders outside those
 * providers. Signed-out visitors get the email address, because an open form would invite spam.
 *
 * Pass a button as children, or `open` + `onOpenChange` to open it from elsewhere (a menu item
 * can't hold the dialog: the menu unmounts when it closes).
 */
export function ReportProblem({ children, open: openProp, onOpenChange }: {
  children?: React.ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openProp ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [message, setMessage] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setState("idle");
    supabase.auth.getSession().then(
      ({ data }) => setSignedIn(!!data.session),
      () => setSignedIn(false),
    );
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    setError(null);
    const { error } = await supabase.from("app_feedback").insert({
      message: message.trim(),
      // Path only: the query string can hold things that aren't ours to store.
      page: window.location.pathname.slice(0, 300),
      user_agent: navigator.userAgent.slice(0, 400),
    });
    if (error) {
      setState("idle");
      setError(
        error.message.startsWith("Rate limit")
          ? "You've sent a few messages already. Please try again in an hour."
          : `That didn't send. Try again, or email ${CONTACT_EMAIL}.`,
      );
      return;
    }
    setMessage("");
    setState("sent");
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {children && <DialogTrigger asChild>{children}</DialogTrigger>}
      <DialogContent>
        {state === "sent" ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Check className="h-5 w-5 text-primary" aria-hidden="true" /> Message sent
              </DialogTitle>
              <DialogDescription>Thank you. We read every message.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button onClick={() => setOpen(false)}>Close</Button>
            </DialogFooter>
          </>
        ) : signedIn === false ? (
          <DialogHeader>
            <DialogTitle>Report a problem</DialogTitle>
            <DialogDescription>
              Email us at{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline underline-offset-2">
                {CONTACT_EMAIL}
              </a>{" "}
              and tell us what went wrong. If you have an account, sign in to send it from here.
            </DialogDescription>
          </DialogHeader>
        ) : (
          <form onSubmit={submit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Report a problem</DialogTitle>
              <DialogDescription>
                Tell us what went wrong. We also get the page you're on and your browser version.
              </DialogDescription>
            </DialogHeader>
            <Textarea
              aria-label="What went wrong?"
              value={message}
              maxLength={MAX}
              rows={6}
              autoFocus
              onChange={(e) => setMessage(e.target.value)}
              placeholder="What did you do, and what happened? Add your email if you'd like a reply."
            />
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={!message.trim() || !signedIn || state === "sending"}>
                {state === "sending" ? "Sending…" : "Send"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
