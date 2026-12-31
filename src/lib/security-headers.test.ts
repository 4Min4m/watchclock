import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCsp, securityHeaders, sentryCspReportUri, withSecurityHeaders } from "./security-headers.ts";

test("sentry CSP report uri from a DSN", () => {
  assert.equal(sentryCspReportUri("https://abc123@o42.ingest.de.sentry.io/789"),
    "https://o42.ingest.de.sentry.io/api/789/security/?sentry_key=abc123");
  assert.equal(sentryCspReportUri(undefined), null);
  assert.equal(sentryCspReportUri("not a url"), null);
  assert.equal(sentryCspReportUri("https://o42.ingest.sentry.io/789"), null); // no key
});

test("CSP: report-only by default, enforced on request; frame-ancestors none; report-uri when known", () => {
  const ro = securityHeaders({ sentryDsn: "https://k@o1.ingest.sentry.io/2" });
  assert.ok(ro["Content-Security-Policy-Report-Only"]);
  assert.equal(ro["Content-Security-Policy"], undefined);
  assert.match(ro["Content-Security-Policy-Report-Only"], /frame-ancestors 'none'/);
  assert.match(ro["Content-Security-Policy-Report-Only"], /report-uri https:\/\/o1\.ingest\.sentry\.io\/api\/2\/security\/\?sentry_key=k$/);
  assert.ok(securityHeaders({ enforce: true })["Content-Security-Policy"]);
  assert.doesNotMatch(buildCsp(null), /report-uri/);
});

test("CSP allows what the app loads", () => {
  const csp = buildCsp(null);
  for (const needle of ["https://*.supabase.co", "wss://*.supabase.co", "https://fonts.googleapis.com",
                        "https://fonts.gstatic.com", "img-src 'self' data: blob: https:", "worker-src 'self' blob:", "https://us.i.posthog.com"]) {
    assert.ok(csp.includes(needle), needle);
  }
});

test("CSP allows Google's sign-in button (script, iframe, style, calls)", () => {
  const csp = buildCsp(null);
  const dir = (name: string) => csp.split("; ").find((d) => d.startsWith(name + " ")) ?? "";
  assert.ok(dir("script-src").includes("https://accounts.google.com/gsi/client"));
  assert.ok(dir("frame-src").includes("https://accounts.google.com/gsi/"));
  assert.ok(dir("style-src").includes("https://accounts.google.com/gsi/style"));
  assert.ok(dir("connect-src").includes("https://accounts.google.com/gsi/"));
});

test("withSecurityHeaders keeps body, status and the app's own headers", async () => {
  const res = withSecurityHeaders(
    new Response("<html>hi</html>", { status: 201, headers: { "content-type": "text/html", "X-Frame-Options": "SAMEORIGIN" } }),
    securityHeaders(),
  );
  assert.equal(res.status, 201);
  assert.equal(await res.text(), "<html>hi</html>");
  assert.equal(res.headers.get("content-type"), "text/html");
  assert.equal(res.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(res.headers.get("strict-transport-security") ?? "", /max-age=63072000/);
});
