import { createFileRoute } from "@tanstack/react-router";
import { useState, useCallback } from "react";
import { useDropzone } from "react-dropzone";
import { motion, AnimatePresence } from "framer-motion";
import { UploadCloud, FileArchive, CheckCircle2, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/import")({
  ssr: false,
  component: ImportPage,
});

type Status = "idle" | "uploading" | "processing" | "done";

function ImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState<Status>("idle");

  const onDrop = useCallback((files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (!f.name.toLowerCase().endsWith(".zip")) {
      toast.error("Please upload a .zip backup from TV Time");
      return;
    }
    setFile(f);
    setStatus("idle");
    setProgress(0);
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { "application/zip": [".zip"] },
    multiple: false,
  });

  async function startImport() {
    if (!file) return;
    setStatus("uploading");
    // Simulate a smooth upload/processing progression.
    // Wire this to your existing Supabase Storage upload + edge job when ready.
    for (let p = 0; p <= 60; p += 4) {
      setProgress(p);
      await new Promise((r) => setTimeout(r, 60));
    }
    setStatus("processing");
    for (let p = 60; p <= 100; p += 3) {
      setProgress(p);
      await new Promise((r) => setTimeout(r, 80));
    }
    setStatus("done");
    toast.success("Import completed");
  }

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
          or click to browse — .zip only, up to 100 MB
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
                  <Loader2 className="h-4 w-4 animate-spin" /> Processing your library…
                </span>
              )}
              {status === "done" && (
                <span className="flex items-center gap-2 text-primary">
                  <CheckCircle2 className="h-4 w-4" /> All set!
                </span>
              )}
            </div>
            <div className="text-xs text-muted-foreground">{progress}%</div>
          </div>
          <Progress value={progress} className="h-1.5" />
          <div className="mt-6 flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                setFile(null);
                setStatus("idle");
                setProgress(0);
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={startImport}
              disabled={status !== "idle" && status !== "done"}
            >
              {status === "done" ? "Import another" : "Start import"}
            </Button>
          </div>
        </motion.div>
      )}
    </div>
  );
}