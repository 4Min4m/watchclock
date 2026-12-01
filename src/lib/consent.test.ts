import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSENT_KEY, getConsent, setConsent } from "./consent.ts";

function memory(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

test("consent: no choice by default", () => assert.equal(getConsent(memory()), null));
test("consent: stored choices round-trip", () => {
  const s = memory();
  setConsent("granted", s);
  assert.equal(getConsent(s), "granted");
  setConsent("denied", s);
  assert.equal(getConsent(s), "denied");
});
test("consent: unknown stored values count as no choice", () =>
  assert.equal(getConsent(memory({ [CONSENT_KEY]: "yes" })), null));
test("consent: blocked storage counts as no choice and never throws", () => {
  const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(getConsent(blocked), null);
  assert.doesNotThrow(() => setConsent("granted", blocked));
  assert.equal(getConsent(null), null);
});
