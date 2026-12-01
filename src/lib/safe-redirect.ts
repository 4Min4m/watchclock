/**
 * Is `path` safe to navigate to after sign-in (audit L6)? Only same-site paths: it must start
 * with exactly one "/". "//evil.com" and "/\evil.com" are protocol-relative — browsers treat both
 * as another host — and control characters (tabs, newlines) are stripped by URL parsers, which
 * can turn "/\t/evil.com" into "//evil.com".
 */
export function isSafeRedirect(path: string): boolean {
  return path.startsWith("/") && path[1] !== "/" && path[1] !== "\\" && !/[\u0000-\u001f\u007f]/.test(path);
}
