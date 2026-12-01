import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { setSentryUser } from "@/lib/sentry";
import { identifyAnalyticsUser } from "@/lib/analytics";

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  loading: boolean;
  signIn: (email: string, password: string, captchaToken?: string) => Promise<{ error: string | null }>;
  /** alreadyRegistered: true means Supabase silently no-op'd the signup —
   *  this email already has a confirmed account (see the identities-array
   *  check below). Distinguishing this from a genuine new signup is what
   *  prevents the "ghost account" confusion of signing up with an email
   *  that's already tied to a Google-linked account. */
  signUp: (email: string, password: string, captchaToken?: string) => Promise<{ error: string | null; alreadyRegistered?: boolean }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

async function healAvatar(user: User) {
  const providerAvatar =
    (user.user_metadata?.avatar_url as string | undefined) ??
    (user.user_metadata?.picture as string | undefined);
  if (!providerAvatar) return;

  // Only fill when the stored avatar is missing — a single round trip, and
  // it no-ops for the >99% of logins that already have one. RLS: the update
  // policy is auth.uid() = id, which this satisfies (it's the user's own row).
  const { data } = await supabase
    .from("profiles")
    .select("avatar_url")
    .eq("id", user.id)
    .maybeSingle();

  if (data && data.avatar_url == null) {
    await supabase
      .from("profiles")
      .update({ avatar_url: providerAvatar })
      .eq("id", user.id);
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      setSentryUser(s?.user?.id ?? null);
      identifyAnalyticsUser(s?.user?.id ?? null);
      // Ghost-guest fix: signOut clears storage but doesn't navigate. On
      // SIGNED_OUT we hard-reload to `/` so the auth guard re-runs cleanly
      // and any component holding stale user state is discarded. Full
      // reload > router navigate here — it also flushes React Query cache
      // without needing to manually invalidateQueries(user_id) everywhere.
      if (event === "SIGNED_OUT") {
        window.location.href = "/";
      }

      // Avatar self-heal. Google signup has a race where the profile row is
      // created before raw_user_meta_data is populated, leaving avatar_url
      // NULL forever (handle_new_user runs once, on conflict do nothing).
      // Here we top up a MISSING avatar from current provider metadata on
      // every sign-in. Fill-only: never overwrites a custom avatar a user
      // set themselves. .update() not .upsert() — profiles has no INSERT
      // policy (the row already exists; the signup trigger owns creation).
      if (event === "SIGNED_IN" && s?.user) {
        void healAvatar(s.user);
      }
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const value: AuthContextValue = {
    session,
    user: session?.user ?? null,
    loading,
    signIn: async (email, password, captchaToken) => {
      const { error } = await supabase.auth.signInWithPassword({
        email, password, options: captchaToken ? { captchaToken } : undefined,
      });
      return { error: error?.message ?? null };
    },
    signUp: async (email, password, captchaToken) => {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: window.location.origin + "/dashboard", ...(captchaToken ? { captchaToken } : {}) },
      });
      if (error) return { error: error.message };
      // Supabase deliberately returns a fake "success" (no error) when the
      // email already belongs to a CONFIRMED account — e.g. one created via
      // Google — to avoid leaking which emails are registered. An empty
      // `identities` array on the returned user is the documented signal
      // that this happened: no new account was actually created.
      // https://supabase.com/docs/guides/auth/auth-identity-linking
      const alreadyRegistered = data.user?.identities?.length === 0;
      return { error: null, alreadyRegistered };
    },
    signOut: async () => {
      await supabase.auth.signOut();
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be inside AuthProvider");
  return ctx;
}
