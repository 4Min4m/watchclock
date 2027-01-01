import test from "node:test";
import assert from "node:assert/strict";
import { importFilesProblem, MAX_IMPORT_FILES, MAX_UPLOAD_BYTES } from "./import-files.ts";

const f = (name: string, size = 10) => ({ name, size });

test("one zip, or one or more CSV files, are accepted", () => {
  assert.equal(importFilesProblem([f("export.zip")]), null);
  assert.equal(importFilesProblem([f("EXPORT.ZIP")]), null);
  assert.equal(importFilesProblem([f("tracking-prod-records-v2.csv")]), null);
  assert.equal(importFilesProblem([f("tracking-prod-records-v2 (1).csv"), f("tracking-prod-records.CSV")]), null);
});

test("anything else is refused with a reason", () => {
  assert.match(importFilesProblem([])!, /Choose your export/);
  assert.match(importFilesProblem([f("a.csv"), f("photo.jpg")])!, /"photo.jpg" isn't/);
  assert.match(importFilesProblem([f("a.zip"), f("a.csv")])!, /not both/);
  assert.match(importFilesProblem([f("a.zip"), f("b.zip")])!, /one \.zip/);
  assert.match(importFilesProblem([f("a.csv", 0)])!, /is empty/);
  assert.match(importFilesProblem(Array.from({ length: MAX_IMPORT_FILES + 1 }, () => f("a.csv")))!, /at most 50/);
});

test("the size limit counts all files together", () => {
  const half = MAX_UPLOAD_BYTES / 2;
  assert.equal(importFilesProblem([f("a.csv", half), f("b.csv", half)]), null);
  assert.match(importFilesProblem([f("a.csv", half), f("b.csv", half + 1)])!, /50 MB/);
});
