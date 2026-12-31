/**
 * Security headers for every response the app server returns (audit M3). Applied in
 * src/server.ts, which every page goes through whatever the Nitro preset, so this doesn't depend
 * on vercel.json being honoured for prebuilt output.
 *
 * The Content-Security-Policy starts in REPORT-ONLY mode: a wrong policy would break the live site,
 * and the production build can't be exercised in CI (the e2e tests run the dev server). Violations
 * go to Sentry's security endpoint when a DSN is configured. Once Sentry shows none for a while,
 * set CSP_ENFORCE to true. frame-ancestors is enforced from day one via its own header.
 */
export const CSP_ENFORCE = false;

const CSP_DIRECTIVES: Record<string, string[]> = {
  "default-src": ["'self'"],
  // TanStack Start hydration uses inline <script>; PostHog may load small helpers from its assets host.
  "script-src": ["'self'", "'unsafe-inline'", "https://us-assets.i.posthog.com", "https://eu-assets.i.posthog.com",
                 "https://challenges.cloudflare.com", "https://accounts.google.com/gsi/client"],
  // Cloudflare Turnstile (sign-up CAPTCHA) and Google's "Continue with Google" button render in iframes.
  "frame-src": ["https://challenges.cloudflare.com", "https://accounts.google.com/gsi/"],
  "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://accounts.google.com/gsi/style"],
  "font-src": ["'self'", "data:", "https://fonts.gstatic.com"],
  // Posters (TMDB), preset avatars (data: SVG), Google/other https avatars.
  "img-src": ["'self'", "data:", "blob:", "https:"],
  "connect-src": [
    "'self'",
    "https://*.supabase.co", "wss://*.supabase.co",
    "https://*.ingest.sentry.io", "https://*.ingest.us.sentry.io", "https://*.ingest.de.sentry.io",
    "https://us.i.posthog.com", "https://eu.i.posthog.com",
    "https://us-assets.i.posthog.com", "https://eu-assets.i.posthog.com",
    // Google Identity Services (components/auth/GoogleSignInButton.tsx)
    "https://accounts.google.com/gsi/",
  ],
  // blob: — Sentry Session Replay compresses recordings in a worker made from a blob: URL.
  "worker-src": ["'self'", "blob:"],
  "manifest-src": ["'self'"],
  "frame-ancestors": ["'none'"],
  "base-uri": ["'self'"],
  "form-action": ["'self'"],
  "object-src": ["'none'"],
};

/** Sentry's CSP report endpoint from a DSN like https://<key>@o123.ingest.sentry.io/456. */
export function sentryCspReportUri(dsn: string | undefined): string | null {
  if (!dsn) return null;
  try {
    const u = new URL(dsn);
    const project = u.pathname.replace(/^\/+|\/+$/g, "");
    if (!u.username || !/^\d+$/.test(project)) return null;
    return `${u.protocol}//${u.host}/api/${project}/security/?sentry_key=${u.username}`;
  } catch {
    return null;
  }
}

export function buildCsp(reportUri: string | null): string {
  const parts = Object.entries(CSP_DIRECTIVES).map(([k, v]) => `${k} ${v.join(" ")}`);
  if (reportUri) parts.push(`report-uri ${reportUri}`);
  return parts.join("; ");
}

export function securityHeaders(opts: { sentryDsn?: string; enforce?: boolean } = {}): Record<string, string> {
  const csp = buildCsp(sentryCspReportUri(opts.sentryDsn));
  return {
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    [(opts.enforce ?? CSP_ENFORCE) ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only"]: csp,
  };
}

/** Same response with the security headers added (headers already set by the app win). */
export function withSecurityHeaders(response: Response, headers: Record<string, string>): Response {
  const merged = new Headers(response.headers);
  for (const [k, v] of Object.entries(headers)) if (!merged.has(k)) merged.set(k, v);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
}
