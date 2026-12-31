import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { makeGoogleNonce } from "./google-nonce.ts";

test("google nonce: hashed is the hex SHA-256 of raw (what Supabase checks)", async () => {
  const { raw, hashed } = await makeGoogleNonce();
  assert.match(raw, /^[A-Za-z0-9]{40,}$/);
  assert.match(hashed, /^[0-9a-f]{64}$/);
  assert.equal(hashed, createHash("sha256").update(raw).digest("hex"));
});

test("google nonce: a new one every time", async () => {
  const a = await makeGoogleNonce();
  const b = await makeGoogleNonce();
  assert.notEqual(a.raw, b.raw);
});
