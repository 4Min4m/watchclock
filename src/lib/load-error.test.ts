import { test } from "node:test";
import assert from "node:assert/strict";
import { isServiceError, loadFailed } from "./load-error.ts";

test("outages are recognised", () => {
  for (const e of [
    new TypeError("Failed to fetch"), // Chrome
    new TypeError("NetworkError when attempting to fetch resource."), // Firefox
    new TypeError("Load failed"), // Safari
    { code: "", message: "TypeError: Failed to fetch", details: "", hint: "" },
    { code: "PGRST002", message: "Could not query the database for the schema cache" },
    { code: "57014", message: "canceling statement due to statement timeout" },
    Object.assign(new Error("{}"), { name: "AuthRetryableFetchError", status: 503 }),
    { message: "<html>503 Service Unavailable</html>" },
    { message: "upstream unavailable", code: undefined },
  ]) assert.equal(isServiceError(e), true, JSON.stringify(e));
});

test("bugs and refused requests are not outages", () => {
  for (const e of [
    new TypeError("Cannot read properties of undefined (reading 'map')"),
    new Error("boom"),
    { code: "42501", message: "permission denied for table x" },
    { code: "PGRST116", message: "no rows" },
    { code: "42883", message: "function does not exist" },
    null, undefined, "text",
  ]) assert.equal(isServiceError(e), false, String(e));
});

test("loadFailed: failed or offline with nothing to show; never for empty, loading or older data", () => {
  const q = { data: undefined as unknown, isError: false, isPaused: false };
  assert.equal(loadFailed({ ...q, isError: true }), true);
  assert.equal(loadFailed({ ...q, isPaused: true }), true);
  assert.equal(loadFailed(q), false);
  assert.equal(loadFailed({ ...q, data: [] }), false);
  assert.equal(loadFailed({ ...q, data: null }), false);
  assert.equal(loadFailed({ ...q, data: [1], isError: true }), false);
});
