/**
 * Nonce for "Sign in with Google" (Google Identity Services + supabase.auth.signInWithIdToken).
 * Google puts the HASHED nonce into the ID token it signs; Supabase receives the RAW nonce, hashes
 * it and checks the two match. That ties the token to this page load, so a token stolen from
 * somewhere else can't be replayed here.
 */
export interface GoogleNonce {
  /** Sent to Supabase (signInWithIdToken({ nonce })). */
  raw: string;
  /** Sent to Google (google.accounts.id.initialize({ nonce })): hex SHA-256 of `raw`. */
  hashed: string;
}

export async function makeGoogleNonce(): Promise<GoogleNonce> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const raw = btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, "");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  const hashed = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return { raw, hashed };
}
