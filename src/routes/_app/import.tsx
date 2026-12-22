import { createFileRoute } from "@tanstack/react-router";
import { useState, useCallback, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDropzone } from "react-dropzone";
import { motion, AnimatePresence } from "framer-motion";
import { UploadCloud, FileArchive, CheckCircle2, Loader2, AlertTriangle } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { supabase, functionUrl, SUPABASE_ANON_KEY } from "@/lib/supabase";
import type { ImportJob } from "@/lib/types";
import { toast } from "sonner";
import { seo } from "@/lib/seo";
import { track } from "@/lib/analytics";

export const Route = createFileRoute("/_app/import")({
  ssr: false,
  head: () => ({ 
    meta: seo({ title: "Import Data", noindex: true }) 
  }),
  component: ImportPage,
});

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

type Status = "idle" | "uploading" | "processing" | "done" | "failed";

/**
 * Real import flow. The ZIP parser needs the service-role key and a server
 * runtime, so it lives in the `import-tvtime` Edge Function:
 *   1. POST the zip with the user's JWT → function creates an import_jobs
 *      row, kicks off processing in the background, returns { jobId } (202);
 *   2. poll the job row (RLS: users read their own jobs) every 1.5s and map
 *      the real phase/row counts onto the progress bar — no simulated bars.
 * Every write in the pipeline is idempotent, so retrying a failed upload of
 * the same zip is always safe.
 */
function ImportPage() {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [jobId, setJobId] = useState<string | null>(null);
  const [username, setUsername] = useState<string>("");

  // Fetch current user's username
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data.user?.user_metadata?.username) {
        setUsername(data.user.user_metadata.username);
      }
    });
  }, []);

  const onDrop = useCallback((files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (!f.name.toLowerCase().endsWith(".zip")) {
      toast.error("Please upload a .zip backup from TV Time");
      return;
    }
    if (f.size > MAX_UPLOAD_BYTES) {
      toast.error("File exceeds the 50 MB limit");
      return;
    }
    setFile(f);
    setStatus("idle");
    setJobId(null);
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { "application/zip": [".zip"] },
    multiple: false,
  });

  const job = useQuery({
    enabled: !!jobId && (status === "processing" || status === "uploading"),
    queryKey: ["import-job", jobId],
    refetchInterval: (query) => {
      const s = query.state.data?.status;
      // Stop polling once terminal — otherwise we hammer the DB forever.
      return s === "completed" || s === "completed_with_errors" || s === "failed"
        ? false
        : 1500;
    },
    queryFn: async () => {
      const { data, error } = await supabase
        .from("import_jobs")
        .select(
          "id, status, phase, rows_parsed, shows_imported, episodes_imported, watches_imported, watchlist_imported, ratings_imported, rows_failed, error_message",
        )
        .eq("id", jobId!)
        .maybeSingle();
      if (error) throw error;
      return data as ImportJob | null;   // ← pure: no setState, no toasts
    },
  });

  // Side effects live HERE, keyed on the job status so they fire exactly once.
  useEffect(() => {
    const j = job.data;
    if (!j) return;

    if (j.status === "completed" || j.status === "completed_with_errors") {
      setStatus("done");
      toast.success(
        j.status === "completed"
          ? `Imported ${j.watches_imported.toLocaleString()} watch events`
          : `Imported with ${j.rows_failed} unmatched rows — review them later`,
      );
      track("import_completed", {
        status: j.status,
        watches_imported: j.watches_imported,
        rows_failed: j.rows_failed,
      });
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["library"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
      qc.invalidateQueries({ queryKey: ["user-stats"] });   // ← stats changed too
    } else if (j.status === "failed") {
      setStatus("failed");
      track("import_failed", { stage: "processing" });
      toast.error(j.error_message ?? "Import failed");
    }
  }, [job.data?.status]);   // only re-run when the STATUS changes

  async function startImport() {
    if (!file) return;
    setStatus("uploading");
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Your session expired — sign in again.");

      const form = new FormData();
      form.append("file", file);

      const res = await fetch(functionUrl("import-tvtime"), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: SUPABASE_ANON_KEY,
        },
        body: form,
      });
      const body = (await res.json().catch(() => ({}))) as {
        jobId?: string;
        error?: string;
      };
      if (!res.ok || !body.jobId) {
        throw new Error(body.error ?? `Upload failed (${res.status})`);
      }
      setJobId(body.jobId);
      setStatus("processing");
      track("import_started", { file_mb: Math.round((file.size / 1024 / 1024) * 10) / 10 });
    } catch (e) {
      track("import_failed", { stage: "upload" });
      setStatus("failed");
      toast.error((e as Error).message);
    }
  }

  const progress = progressFor(status, job.data ?? null);

  return (
    <div className="mx-auto max-w-3xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Migrate"
        title="Import from TV Time"
        subtitle="Drop your TV Time backup .zip and we'll rebuild your library, watch history, and watchlist."
      />

      <div
        {...getRootProps()}
        className={`relative flex min-h-[280px] cursor-pointer flex-col items-center justify-center overflow-hidden rounded-3xl border-2 border-dashed p-10 text-center transition-all ${
          isDragActive
            ? "border-primary bg-primary/5"
            : "border-border bg-card hover:border-primary/50"
        }`}
      >
        <input {...getInputProps()} />
        <motion.div
          animate={{ y: isDragActive ? -6 : 0 }}
          className="grid h-16 w-16 place-items-center rounded-2xl bg-primary/15 text-primary"
        >
          <UploadCloud className="h-8 w-8" />
        </motion.div>
        <h3 className="mt-4 text-lg font-semibold">
          {isDragActive ? "Drop the file here" : "Drag & drop your backup"}
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          or click to browse — .zip only, up to 50 MB
        </p>

        <AnimatePresence>
          {file && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="mt-6 flex items-center gap-3 rounded-xl border border-border bg-background/60 px-4 py-3 text-left backdrop-blur"
            >
              <FileArchive className="h-5 w-5 text-primary" />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{file.name}</div>
                <div className="text-xs text-muted-foreground">
                  {(file.size / 1024 / 1024).toFixed(1)} MB
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {file && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="mt-6 rounded-2xl border border-border bg-card p-6"
        >
          <div className="mb-4 flex items-center justify-between">
            <div className="text-sm font-medium">
              {status === "idle" && "Ready to import"}
              {status === "uploading" && (
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" /> Uploading…
                </span>
              )}
              {status === "processing" && (
                <span className="flex items-center gap-2 text-primary">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {phaseLabel(job.data?.phase)}
                </span>
              )}
              {status === "done" && (
                <span className="flex items-center gap-2 text-primary">
                  <CheckCircle2 className="h-4 w-4" /> All set!
                </span>
              )}
              {status === "failed" && (
                <span className="flex items-center gap-2 text-destructive">
                  <AlertTriangle className="h-4 w-4" />
                  {job.data?.error_message ?? "Import failed — you can retry safely"}
                </span>
              )}
            </div>
            <div className="text-xs text-muted-foreground">{progress}%</div>
          </div>
          <Progress value={progress} className="h-1.5" />

          <p className="mt-2 text-xs text-muted-foreground">
            Importing into <span className="font-medium text-foreground">@{username}</span>.
            Make sure this is the right account — imported history is tied to it.
          </p>

          {(status === "processing" || status === "done") && job.data && (
            <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-muted-foreground sm:grid-cols-3">
              <span>{job.data.shows_imported.toLocaleString()} shows</span>
              <span>{job.data.episodes_imported.toLocaleString()} episodes</span>
              <span>{job.data.watches_imported.toLocaleString()} watch events</span>
              <span>{job.data.watchlist_imported.toLocaleString()} watchlist items</span>
              <span>{job.data.ratings_imported.toLocaleString()} ratings</span>
              {job.data.rows_failed > 0 && (
                <span className="text-destructive">
                  {job.data.rows_failed} unmatched rows
                </span>
              )}
            </div>
          )}

          <div className="mt-6 flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                setFile(null);
                setStatus("idle");
                setJobId(null);
              }}
              disabled={status === "uploading" || status === "processing"}
            >
              Cancel
            </Button>
            <Button
              onClick={status === "done" ? () => { setFile(null); setStatus("idle"); setJobId(null); } : startImport}
              disabled={status === "uploading" || status === "processing"}
            >
              {status === "done" ? "Import another" : status === "failed" ? "Retry import" : "Start import"}
            </Button>
          </div>
        </motion.div>
      )}
    </div>
  );
}

/** Map real pipeline phases onto the bar (weights roughly match wall time). */
function progressFor(status: Status, job: ImportJob | null): number {
  if (status === "idle") return 0;
  if (status === "uploading") return 8;
  if (status === "done") return 100;
  if (status === "failed") return 100;
  switch (job?.phase) {
    case "parsing": return 20;
    case "shows": return 40;
    case "episodes": return 60;
    case "watch_history": return 80;
    case "watchlist": return 90;
    case "ratings": return 96;
    case "done": return 100;
    default: return 12;
  }
}

function phaseLabel(phase?: string | null): string {
  switch (phase) {
    case "parsing": return "Reading your backup…";
    case "shows": return "Matching shows…";
    case "episodes": return "Building episode catalog…";
    case "watch_history": return "Restoring watch history…";
    case "watchlist": return "Restoring watchlist…";
    case "ratings": return "Restoring ratings…";
    default: return "Processing your library…";
  }
}