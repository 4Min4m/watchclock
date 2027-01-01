/**
 * Edge Function: import-tvtime
 *
 * The TV Time ZIP importer needs the service-role key and a server runtime —
 * it can never run in the SPA. This function is a thin transport around the
 * exact same pipeline modules from the original backend (copied into ./lib,
 * see deploy instructions):
 *
 *   1. verify the caller's JWT (anon client + Authorization header);
 *   2. validate the multipart upload: one export zip, or loose CSV files from it ("file" fields);
 *   3. create an import_jobs row and return 202 { jobId } immediately;
 *   4. run the full pipeline in the background via EdgeRuntime.waitUntil —
 *      the SPA polls import_jobs (RLS: read-own) for live progress.
 *
 * Deploy:
 *   supabase functions deploy import-tvtime
 * Secrets (SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are
 * injected automatically by the platform).
 */
import { Buffer } from "node:buffer";
// The pipeline modules use Node's global Buffer — shim it before importing.
(globalThis as Record<string, unknown>).Buffer ??= Buffer;

import { createClient } from "@supabase/supabase-js";
import { runTvTimeImport } from "./lib/importer.ts";
import { checkUpload, SUPPORTED_FILES_HINT, type UploadedFile } from "./lib/parser.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "content-type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // ---- 1. Authenticate the caller ------------------------------------------
  const authHeader = req.headers.get("Authorization") ?? "";
  const anon = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } },
  );
  const {
    data: { user },
  } = await anon.auth.getUser();
  if (!user) return json({ error: "Unauthorized. Please sign in before importing." }, 401);

  // ---- 2. Validate the upload -----------------------------------------------
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: 'Expected multipart/form-data with a "file" field.' }, 400);
  }
  const uploads = form.getAll("file").filter((f): f is File => f instanceof File);
  if (uploads.length === 0) {
    return json({ error: `No file received. ${SUPPORTED_FILES_HINT}` }, 400);
  }
  const totalBytes = uploads.reduce((n, f) => n + f.size, 0);
  if (totalBytes === 0) return json({ error: "Uploaded file is empty." }, 400);
  if (totalBytes > MAX_UPLOAD_BYTES) {
    return json({ error: `Upload exceeds the ${MAX_UPLOAD_BYTES / 1024 / 1024} MB limit.` }, 413);
  }

  const files: UploadedFile[] = [];
  for (const f of uploads) files.push({ name: f.name.slice(-200), data: new Uint8Array(await f.arrayBuffer()) });
  const problem = checkUpload(files);
  if (problem) return json({ error: problem }, 422);

  // ---- 3. Service-role client + concurrency guard + job row -----------------
  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  // Rate limit: 5 import attempts/hour/user. The concurrency guard below
  // already stops two imports running at once; this stops rapid repeated
  // attempts (e.g. retrying a broken upload in a tight loop) from chewing
  // through server time and TMDB enrichment quota.
  const { data: allowed, error: rlError } = await admin.rpc("check_rate_limit", {
    p_user_id: user.id,
    p_bucket: "import-tvtime",
    p_max: 5,
    p_window_seconds: 3600,
  });
  if (rlError) {
    console.error("Rate limit check failed:", rlError.message);
  } else if (!allowed) {
    return json({ error: "Too many import attempts. Please wait a while before trying again." }, 429);
  }

  // A job silent for 10+ minutes is dead (its worker was killed: memory, wall-clock
  // limit, redeploy); without this the user could never import again. Same rule as
  // the expire-stale-imports cron (supabase/sql/2026-11-30_stale_import_jobs.sql).
  const { error: expireErr } = await admin.rpc("expire_stale_import_jobs", { p_silent_minutes: 10 });
  if (expireErr) console.error("expire_stale_import_jobs failed:", expireErr.message);

  const { data: activeJob } = await admin
    .from("import_jobs")
    .select("id")
    .eq("user_id", user.id)
    .in("status", ["pending", "processing"])
    .limit(1)
    .maybeSingle();
  if (activeJob) {
    return json({ error: "An import is already running for your account.", jobId: activeJob.id }, 409);
  }

  const { data: job, error: jobErr } = await admin
    .from("import_jobs")
    .insert({
      user_id: user.id,
      source: "tvtime",
      status: "pending",
      file_name: files.map((f) => f.name).join(", ").slice(0, 255),
      file_size_bytes: totalBytes,
    })
    .select("id")
    .single();
  if (jobErr || !job) {
    console.error("Failed to create import job:", jobErr?.message);
    return json({ error: "Internal error. Please try again." }, 500);
  }

  // ---- 4. Process in the background, respond immediately --------------------
  EdgeRuntime.waitUntil(
    runTvTimeImport({ admin, userId: user.id, jobId: job.id, files }).catch((err) => {
      // runTvTimeImport already marked the job failed; this guards the runtime.
      console.error(`[import:${job.id}] fatal:`, err instanceof Error ? err.message : err);
    }),
  );

  return json({ jobId: job.id, message: "Import started. Poll import_jobs for progress." }, 202);
});
