import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { makeGoogleNonce } from "@/lib/google-nonce";
import { GOOGLE_CLIENT_ID, trackGoogleSignUpIfNew } from "@/lib/google-auth";

/**
 * "Continue with Google".
 *
 * With VITE_GOOGLE_CLIENT_ID set, this is Google's own button (Google Identity Services). Google
 * hands the signed ID token straight to this page, and supabase.auth.signInWithIdToken() turns
 * it into a session. Google's popup then names this site (watchclockapp.vercel.app) instead of
 * the Supabase project address that the redirect flow shows ("to continue to <ref>.supabase.co").
 *
 * Without the variable, or if Google's script can't load (ad blockers, networks that block
 * Google), it falls back to the old redirect flow (signInWithOAuth → /auth/callback), so sign-in
 * keeps working either way.
 *
 * Setup: Google Cloud → the OAuth client used by Supabase → Authorized JavaScript origins: the
 * site's origin. Supabase → Auth → Providers → Google: the same client ID (Client IDs field);
 * leave "Skip nonce checks" off. Vercel: VITE_GOOGLE_CLIENT_ID = that client ID (it's public).
 */

const SCRIPT_SRC = "https://accounts.google.com/gsi/client";
const LOAD_TIMEOUT_MS = 8000;

interface GsiCredentialResponse { credential?: string }
declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (opts: Record<string, unknown>) => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
          cancel: () => void;
        };
      };
    };
  }
}

function loadGis(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Google sign-in timed out")), LOAD_TIMEOUT_MS);
    const s = existing ?? Object.assign(document.createElement("script"), { src: SCRIPT_SRC, async: true });
    s.addEventListener("load", () => { clearTimeout(timer); resolve(); });
    s.addEventListener("error", () => { clearTimeout(timer); reject(new Error("Google sign-in failed to load")); });
    if (!existing) document.head.appendChild(s);
  });
}

export function GoogleSignInButton({ nextPath, onSignedIn, onError }: {
  nextPath: string;
  onSignedIn: () => void;
  onError: (message: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "fallback" | "signing-in">(
    GOOGLE_CLIENT_ID ? "loading" : "fallback",
  );
  // Callbacks change every render; Google keeps the first ones it was given.
  const cb = useRef({ onSignedIn, onError });
  useLayoutEffect(() => {
    cb.current = { onSignedIn, onError };
  });

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return;
    let cancelled = false;
    (async () => {
      try {
        const [nonce] = await Promise.all([makeGoogleNonce(), loadGis()]);
        if (cancelled || !ref.current || !window.google) return;
        window.google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          nonce: nonce.hashed,
          ux_mode: "popup",
          auto_select: false,
          itp_support: true,
          callback: async (res: GsiCredentialResponse) => {
            if (!res.credential) return;
            setState("signing-in");
            const { data, error } = await supabase.auth.signInWithIdToken({
              provider: "google",
              token: res.credential,
              nonce: nonce.raw,
            });
            if (error) {
              setState("ready");
              cb.current.onError(error.message);
              return;
            }
            trackGoogleSignUpIfNew(data.user);
            cb.current.onSignedIn();
          },
        });
        window.google.accounts.id.renderButton(ref.current, {
          type: "standard",
          theme: "filled_black",
          size: "large",
          shape: "pill",
          text: "continue_with",
          logo_alignment: "center",
          locale: "en", // the app is English-only; the default follows the browser's language
          width: Math.min(400, Math.max(200, ref.current.offsetWidth || 320)),
        });
        setState("ready");
      } catch {
        if (!cancelled) setState("fallback");
      }
    })();
    return () => {
      cancelled = true;
      window.google?.accounts?.id?.cancel();
    };
  }, []);

  if (state === "fallback") return <RedirectGoogleButton nextPath={nextPath} onError={onError} />;

  return (
    <div className="relative mb-5 flex h-11 w-full items-center justify-center">
      {/* Google draws its button (an iframe) into this div. Its document has no color-scheme, and
          browsers paint an opaque white page behind a frame whose scheme differs from ours (dark),
          so this div has to be light for the frame to stay transparent. */}
      <div ref={ref} style={{ colorScheme: "light" }} className={`flex w-full justify-center ${state === "ready" ? "" : "invisible"}`} />
      {state !== "ready" && (
        <div className="absolute inset-0 flex items-center justify-center gap-2 rounded-full border border-border bg-background/70 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {state === "signing-in" ? "Signing you in…" : "Continue with Google"}
        </div>
      )}
    </div>
  );
}

/** The old flow: full-page redirect to Google, back through Supabase to /auth/callback. */
function RedirectGoogleButton({ nextPath, onError }: { nextPath: string; onError: (m: string) => void }) {
  const [loading, setLoading] = useState(false);
  async function go() {
    setLoading(true);
    // Route Google's callback through /auth/callback so we can honor the redirect breadcrumb.
    const callback = new URL("/auth/callback", window.location.origin);
    callback.searchParams.set("next", nextPath);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callback.toString() },
    });
    if (error) {
      onError(error.message);
      setLoading(false);
    }
  }
  return (
    <button
      type="button"
      onClick={go}
      disabled={loading}
      className="mb-5 inline-flex h-11 w-full items-center justify-center gap-3 rounded-lg border border-border bg-background/70 text-sm font-medium text-foreground transition-all hover:border-primary/40 hover:bg-background disabled:opacity-60"
    >
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <>
          <GoogleIcon className="h-5 w-5" />
          Continue with Google
        </>
      )}
    </button>
  );
}

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.6 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.2-4.2 5.6l6.2 5.2C41.1 35.4 44 30.1 44 24c0-1.3-.1-2.4-.4-3.5z"
      />
    </svg>
  );
}
