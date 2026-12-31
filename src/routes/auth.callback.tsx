import { createFileRoute, redirect } from "@tanstack/react-router";
import { useEffect } from "react";
import { z } from "zod";
import { isSafeRedirect } from "@/lib/safe-redirect";
import { supabase } from "@/lib/supabase";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { trackGoogleSignUpIfNew } from "@/lib/google-auth";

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
      // Email sign-ups are counted when the form is submitted (login.tsx), so only Google here.
      trackGoogleSignUpIfNew(session?.user);
      navigate({ to: session ? (next ?? "/dashboard") : "/login" });
    })();
  }, [navigate, next]);

  return (
    <div className="grid min-h-dvh place-items-center text-sm text-muted-foreground">
      Signing you in…
    </div>
  );
}