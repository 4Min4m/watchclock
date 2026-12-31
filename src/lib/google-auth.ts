import type { User } from "@supabase/supabase-js";
import { track } from "@/lib/analytics";

/** Google OAuth client ID for Google's own sign-in button (components/auth/GoogleSignInButton.tsx).
 *  Public by design: it's in every page that shows the button. Unset = the old redirect flow. */
export const GOOGLE_CLIENT_ID: string | undefined = import.meta.env.VITE_GOOGLE_CLIENT_ID || undefined;

/** A Google account created in the last 10 minutes = this is its first sign-in (a sign-up). */
export function trackGoogleSignUpIfNew(user: User | null | undefined) {
  if (user?.app_metadata?.provider === "google" && Date.now() - Date.parse(user.created_at) < 10 * 60_000) {
    track("sign_up_completed", { method: "google" });
  }
}
