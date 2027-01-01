import {
  createFileRoute,
  useNavigate,
  useSearch,
  Navigate,
  Link,
  redirect,
} from "@tanstack/react-router";
import { useState } from "react";
import { motion } from "framer-motion";
import { AlertCircle, ArrowLeft, Info, Loader2 } from "lucide-react";
import { z } from "zod";
import { isSafeRedirect } from "@/lib/safe-redirect";
import { Logo } from "@/components/brand/Logo";
import { Wordmark } from "@/components/brand/Wordmark";
import { useAuth } from "@/lib/auth";
import { track } from "@/lib/analytics";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Turnstile, TURNSTILE_SITE_KEY } from "@/components/auth/Turnstile";
import { GoogleSignInButton } from "@/components/auth/GoogleSignInButton";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";

/**
 * Sprint 1 additions to Lovable's file:
 *   1. validateSearch: parses the `?redirect=/watchlist` breadcrumb our
 *      _app.tsx guard adds, so successful login lands the user back where
 *      they were trying to go instead of always dumping them on /dashboard.
 *      Uses zod + isSafeRedirect to refuse off-site URLs (incl. "//host") (open-redirect
 *      protection — a login page that accepts arbitrary `redirect=` values
 *      is a phishing amplifier).
 *   2. beforeLoad: mirrors the pre-mount guard used by _app.tsx; keeps
 *      already-authed users from ever seeing a flash of the login card.
 *   3. handleError: normalizes the useAuth return value so we render a
 *      string whether the hook gives us a raw AuthError or a pre-flattened
 *      string. Was silently broken depending on the auth hook's shape.
 *   4. "Back to home" affordance: minimal Link above the card so users can
 *      escape without the browser back button, without touching the
 *      cinematic layout.
 *   5. Password reset: added "Forgot password?" link that triggers a reset
 *      email flow via Supabase's resetPasswordForEmail.
 */
const loginSearchSchema = z.object({
  redirect: z.string().refine(isSafeRedirect).optional().catch(undefined),
  /** Which tab to open: "Sign up" links pass signup, everything else lands on Sign in. */
  mode: z.enum(["signin", "signup"]).optional().catch(undefined),
});

export const Route = createFileRoute("/login")({
  ssr: false,
  validateSearch: loginSearchSchema,
  beforeLoad: async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (session) throw redirect({ to: "/dashboard" });
  },
  component: LoginPage,
});

/** useAuth may return AuthError objects or pre-flattened strings — normalize. */
function toMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return "Something went wrong. Try again.";
}

function LoginPage() {
  const { signIn, signUp, session, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const { redirect: redirectTo, mode: initialMode } = useSearch({ from: "/login" });
  const nextPath = redirectTo ?? "/dashboard";

  const [mode, setMode] = useState<"signin" | "signup">(initialMode ?? "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const setError = (text: string) => setMessage({ kind: "error", text });
  const setInfo = (text: string) => setMessage({ kind: "info", text });
  const [loading, setLoading] = useState(false);
  
  // Password reset state
  const [resetMode, setResetMode] = useState(false);
  // CAPTCHA (only when VITE_TURNSTILE_SITE_KEY is set). Tokens are single-use: reset after each attempt.
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const needCaptcha = !!TURNSTILE_SITE_KEY;
  const [resetting, setResetting] = useState(false);

  // Kept for defense-in-depth: the beforeLoad guard catches this before
  // mount, but this covers the race where a session appears after render.
  if (!authLoading && session) return <Navigate to={nextPath} replace />;

async function sendReset() {
  if (!email.trim()) {
    toast.error("Please enter your email address first");
    return;
  }
  if (needCaptcha && !captchaToken) {
    toast.error("Please complete the check below first");
    return;
  }
  setResetting(true);
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: `${window.location.origin}/auth/reset-password`,
    ...(captchaToken ? { captchaToken } : {}),
  });
  setResetting(false);
  setCaptchaKey((k) => k + 1);
  if (error) {
    toast.error(error.message);
    return;
  }
  // Same message whether or not the account exists — telling an attacker
  // "no such user" leaks which emails are registered.
  toast.success("If that email is registered, a reset link is on its way.");
  setResetMode(false);
}

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    if (needCaptcha && !captchaToken) {
      setError("Please complete the check below first.");
      return;
    }
    setLoading(true);
    const fn = mode === "signin" ? signIn : signUp;
    const result = await fn(email, password, captchaToken ?? undefined);
    setLoading(false);
    setCaptchaKey((k) => k + 1);
    if (result.error) {
      setError(toMessage(result.error));
      return;
    }
    if (mode === "signup") {
      if ("alreadyRegistered" in result && result.alreadyRegistered) {
        // This email already has a confirmed account — likely via Google.
        // No new account was created, so don't imply one was.
        setInfo(
          "An account with this email already exists. Try signing in — if you used Google before, use \"Continue with Google\" instead of a password.",
        );
        return;
      }
      setInfo("Check your email to confirm your account, then sign in.");
      setMode("signin");
      track("sign_up_completed", { method: "email" });
      return;
    }
    navigate({ to: nextPath });
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4 py-16">
      {/* Cinematic background — untouched */}
      <div className="pointer-events-none absolute inset-0">
        <div
          className="absolute inset-0 opacity-70"
          style={{ background: "transparent" }}
        />
        <div className="absolute -left-40 top-1/3 h-96 w-96 rounded-full bg-primary/20 blur-3xl" />
        <div className="absolute -right-40 bottom-1/4 h-96 w-96 rounded-full bg-transparent" />
        <div
          className="absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage:
              "radial-gradient(circle at 1px 1px, white 1px, transparent 0)",
            backgroundSize: "24px 24px",
          }}
        />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: "easeOut" }}
        className="relative z-10 w-full max-w-md"
      >
        {/* Sprint 1: escape hatch back to the marketing site. Sits above
            the card so it doesn't disturb the cinematic composition. */}
        <Link
          to="/"
          className="mb-6 inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          Back to home
        </Link>

        <div className="mb-8 flex flex-col items-center gap-3">
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 0.1, duration: 0.5 }}
            className="grid h-14 w-14 place-items-center rounded-2xl border border-primary/40 bg-primary/10"
          >
            <Logo className="h-9 w-9" />
          </motion.div>
          <Wordmark className="text-lg font-semibold tracking-tight text-foreground" />
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">
            {mode === "signup" ? "Create your account" : "Welcome back"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {mode === "signup" ? "Free, no ads. You'll be tracking in a minute." : "Sign in to pick up where you left off."}
          </p>
        </div>

        <div className="glass rounded-2xl p-8">
          <div className="mb-6 flex gap-1 rounded-lg bg-muted p-1">
            {(["signin", "signup"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMode(m);
                  setResetMode(false);
                  setMessage(null);
                }}
                className={`flex-1 rounded-md py-2 text-sm font-medium transition-all ${
                  mode === m
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {m === "signin" ? "Sign in" : "Create account"}
              </button>
            ))}
          </div>

          <GoogleSignInButton
            nextPath={nextPath}
            onSignedIn={() => navigate({ to: nextPath })}
            onError={(m) => setError(m)}
          />

          <div className="mb-5 flex items-center gap-3 text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
            <div className="h-px flex-1 bg-border" />
            or use email
            <div className="h-px flex-1 bg-border" />
          </div>

          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="bg-background/50"
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                {mode === "signin" && !resetMode && (
                  <button
                    type="button"
                    onClick={() => setResetMode(true)}
                    className="text-xs text-muted-foreground transition-colors hover:text-primary"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              {resetMode ? (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    We'll send you a link to reset your password.
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      onClick={sendReset}
                      disabled={resetting}
                      className="flex-1"
                    >
                      {resetting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        "Send reset link"
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setResetMode(false)}
                      disabled={resetting}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Input
                  id="password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="bg-background/50"
                />
              )}
            </div>

            {message && (
              <motion.div
                role={message.kind === "error" ? "alert" : "status"}
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
                  message.kind === "error"
                    ? "border-destructive/40 bg-destructive/10 text-destructive"
                    : "border-primary/40 bg-primary/10 text-foreground"
                }`}
              >
                {message.kind === "error" ? (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                )}
                <span>{message.text}</span>
              </motion.div>
            )}

            <Turnstile onToken={setCaptchaToken} resetKey={captchaKey} />

            {!resetMode && (
              <Button
                type="submit"
                disabled={loading}
                className="h-11 w-full text-base font-medium"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : mode === "signin" ? (
                  "Sign in"
                ) : (
                  "Create account"
                )}
              </Button>
            )}
          </form>
        </div>

        <p className="mt-6 text-center text-xs text-muted-foreground">
          By continuing you confirm you're 16 or older and agree to our{" "}
          <Link to="/terms" className="underline underline-offset-2 hover:text-foreground">
            Terms of Service
          </Link>{" "}
          and{" "}
          <Link to="/privacy" className="underline underline-offset-2 hover:text-foreground">
            Privacy Policy
          </Link>
          .
        </p>
      </motion.div>
    </div>
  );
}
