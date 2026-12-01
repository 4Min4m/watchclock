import { test } from "node:test";
import assert from "node:assert/strict";
import { isSafeRedirect } from "./safe-redirect.ts";

test("safe redirect: same-site paths pass", () => {
  for (const p of ["/", "/watchlist", "/shows/12-the-wire?mode=tv", "/u/alice#top"]) assert.ok(isSafeRedirect(p), p);
});

test("safe redirect: other hosts and tricks are refused", () => {
  for (const p of ["//evil.com", "/\\evil.com", "/\t/evil.com", "/\n/evil.com", "https://evil.com", "evil.com", "", "javascript:alert(1)"]) {
    assert.ok(!isSafeRedirect(p), JSON.stringify(p));
  }
});

test("safe redirect: every refused value really leaves the site, every accepted one stays", () => {
  const base = "https://watchclock.example";
  for (const p of ["/", "/a//b", "/watchlist", "//evil.com", "/\\evil.com", "/\t/evil.com"]) {
    const stays = new URL(p, base).origin === base;
    assert.equal(isSafeRedirect(p), stays, JSON.stringify(p));
  }
});
