// Run with: npm test   (node's built-in test runner; strips the types, no build step)
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchAllRows, PAGE_SIZE } from "./paging.ts";

/** Stand-in for PostgREST: honours .range(from, to) but never returns more than max-rows=1000. */
function source(n: number, calls: string[] = []) {
  const all = Array.from({ length: n }, (_, i) => ({ id: i + 1 }));
  return (from: number, to: number) => {
    calls.push(`${from}-${to}`);
    return Promise.resolve({ data: all.slice(from, Math.min(to + 1, from + PAGE_SIZE)), error: null });
  };
}

for (const [n, requests] of [[0, 1], [999, 1], [1000, 2], [1001, 2], [3461, 4], [25000, 26]] as const) {
  test(`fetchAllRows: ${n} rows in ${requests} request(s), none lost or repeated`, async () => {
    const calls: string[] = [];
    const rows = await fetchAllRows(source(n, calls));
    assert.equal(rows.length, n);
    assert.equal(new Set(rows.map((r) => r.id)).size, n);
    assert.equal(calls.length, requests);
  });
}

test("fetchAllRows: stops at maxPages", async () => {
  assert.equal((await fetchAllRows(source(60_000), 50)).length, 50_000);
});

test("fetchAllRows: passes errors through", async () => {
  await assert.rejects(fetchAllRows(() => Promise.resolve({ data: null, error: new Error("boom") })), /boom/);
});
