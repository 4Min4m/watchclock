import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Check, Loader2, ShieldCheck } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Logo } from "@/components/brand/Logo";
import { toast } from "sonner";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/auth/reset-password")({
  ssr: false,
  head: () => ({ meta: seo({ title: "Reset password", noindex: true }) }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const navigate = useNavigate();
  const [ready, setReady] = useState(false);
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);

  /**
   * Supabase puts the recovery token in the URL hash and its client picks it
   * up automatically, firing a PASSWORD_RECOVERY event and establishing a
   * temporary session. We wait for that session before showing the form —
   * without it, updateUser() has nothing to authorize against and fails.
   */
  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || session) setReady(true);
    });
    // Also handle the case where the session is already established.
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) setReady(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const tooShort = next.length > 0 && next.length < 8;
  const mismatch = confirm.length > 0 && next !== confirm;
  const canSave = next.length >= 8 && next === confirm && !saving;

  async function submit() {
    if (!canSave) return;
    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password: next });
    setSaving(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Password updated — you're signed in");
    navigate({ to: "/dashboard" });
  }

  return (
    <div className="grid min-h-screen place-items-center bg-background px-6">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="relative w-full max-w-md"
      >
        <div
          className="pointer-events-none absolute inset-0 -z-10 opacity-60"
          style={{ background: "var(--gradient-radial-amber)" }}
        />

        <div className="rounded-3xl border border-border bg-card p-8 shadow-[var(--shadow-card)]">
          <div className="mb-6 flex items-center gap-3">
            <Logo className="h-9 w-9" glow />
            <div>
              <div className="text-lg font-semibold tracking-tight">
                Watch<span className="text-primary">'</span>Clock
              </div>
              <div className="text-[11px] uppercase tracking-widest text-muted-foreground">
                Set a new password
              </div>
            </div>
          </div>

          {!ready ? (
            <div className="py-8 text-center">
              <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
              <p className="mt-3 text-sm text-muted-foreground">
                Verifying your reset link…
              </p>
              <p className="mx-auto mt-2 max-w-xs text-xs text-muted-foreground">
                If this doesn't resolve, the link may have expired. Request a
                new one from the login page.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary" />
                Link verified. Choose a new password.
              </div>

              <div className="space-y-2">
                <Label htmlFor="new-password">New password</Label>
                <Input
                  id="new-password"
                  type="password"
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                  autoComplete="new-password"
                  className="bg-background/60"
                />
                {tooShort && (
                  <p className="text-[11px] text-destructive">At least 8 characters.</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirm-password">Confirm password</Label>
                <Input
                  id="confirm-password"
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && submit()}
                  autoComplete="new-password"
                  className="bg-background/60"
                />
                {mismatch && (
                  <p className="text-[11px] text-destructive">Passwords don't match.</p>
                )}
              </div>

              <Button className="w-full" onClick={submit} disabled={!canSave}>
                {saving ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Check className="mr-1.5 h-4 w-4" />
                )}
                Set new password
              </Button>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}