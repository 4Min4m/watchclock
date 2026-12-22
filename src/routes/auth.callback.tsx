import { createFileRoute, redirect } from "@tanstack/react-router";
import { useEffect } from "react";
import { z } from "zod";
import { isSafeRedirect } from "@/lib/safe-redirect";
import { supabase } from "@/lib/supabase";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { track } from "@/lib/analytics";

export const Route = createFileRoute("/auth/callback")({
  validateSearch: z.object({ next: z.string().refine(isSafeRedirect).optional().catch(undefined) }),
  component: AuthCallback,
});

function AuthCallback() {
  const navigate = useNavigate();
  const { next } = useSearch({ from: "/auth/callback" });

  useEffect(() => {
    // Supabase's detectSessionInUrl=true (set in your supabase.ts) parses the
    // hash fragment on page load and persists the session. We just wait a
    // tick, then forward. If for any reason no session materializes, bounce
    // back to /login so the user isn't stuck on a blank screen.
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      // A Google account created in the last 10 minutes = this is its first sign-in (sign-up).
      // Email sign-ups are counted when the form is submitted (login.tsx), so only Google here.
      const u = session?.user;
      if (u?.app_metadata?.provider === "google" && Date.now() - Date.parse(u.created_at) < 10 * 60_000) {
        track("sign_up_completed", { method: "google" });
      }
      navigate({ to: session ? (next ?? "/dashboard") : "/login" });
    })();
  }, [navigate, next]);

  return (
    <div className="grid min-h-dvh place-items-center text-sm text-muted-foreground">
      Signing you in…
    </div>
  );
}