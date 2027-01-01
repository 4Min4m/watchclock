import { useEffect, useState } from "react";
import { AlertTriangle, CloudOff, RotateCw } from "lucide-react";
import { ReportProblem } from "@/components/moderation/ReportProblem";
import { Button } from "@/components/ui/button";
import { isServiceError } from "@/lib/load-error";
import { Sentry } from "@/lib/sentry";

/**
 * Last resort for the whole page: the app crashed, or the service can't be reached. Renders outside
 * the app's providers (auth, queries, toasts), so it must not use them.
 *
 * TanStack's errorComponent does NOT report to Sentry by itself: the router swallows the error
 * once it renders this, so it is captured here.
 */
export function FullPageError({ error: raw }: { error: unknown }) {
  const down = isServiceError(raw);
  // Opening a page for the first time needs a file from the server, so being offline lands here too.
  const [offline] = useState(() => typeof navigator !== "undefined" && !navigator.onLine);
  const error = raw instanceof Error ? raw : new Error((raw as { message?: string } | null)?.message ?? String(raw));

  useEffect(() => {
    Sentry.captureException(error, { tags: { boundary: "root", service_down: down } });
    // keyed on the raw value: `error` may be a fresh wrapper each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw]);

  useEffect(() => {
    if (!offline) return;
    const reload = () => window.location.reload();
    window.addEventListener("online", reload);
    return () => window.removeEventListener("online", reload);
  }, [offline]);

  const Icon = offline || down ? CloudOff : AlertTriangle;
  return (
    <div className="grid min-h-screen place-items-center bg-background px-6 text-foreground">
      <div role="alert" className="w-full max-w-md text-center">
        <div className="mx-auto mb-6 grid h-16 w-16 place-items-center rounded-2xl border border-primary/40 bg-primary/10 text-primary">
          <Icon className="h-7 w-7" aria-hidden="true" />
        </div>
        <h1 className="text-3xl font-semibold tracking-tight">
          {offline ? "You're offline" : down ? "We'll be right back" : "Something went wrong"}
        </h1>
        <p className="mx-auto mt-3 max-w-sm text-sm leading-relaxed text-muted-foreground">
          {offline
            ? "Your shows and history are safe. This page loads by itself when you're connected again."
            : down
            ? "WatchClock isn't responding right now. Your shows and history are safe. Check your connection, or try again in a few minutes."
            : "This page crashed. Your shows and history are safe. Trying again usually fixes it."}
        </p>

        {/* Dev only: the real message. Users never see internals. */}
        {import.meta.env.DEV && (
          <pre className="mt-6 overflow-x-auto rounded-xl border border-border bg-card p-4 text-left text-[11px] leading-relaxed text-destructive">
            {error.message}
            {error.stack ? `\n\n${error.stack.split("\n").slice(0, 6).join("\n")}` : ""}
          </pre>
        )}

        <div className="mt-8 flex flex-wrap justify-center gap-3">
          {/* A full reload, so it also picks up a new version of the app. */}
          <Button onClick={() => window.location.reload()}>
            <RotateCw className="mr-1.5 h-4 w-4" /> Try again
          </Button>
          <Button variant="outline" asChild><a href="/">Go home</a></Button>
        </div>
        <ReportProblem>
          <Button variant="link" className="mt-4 text-muted-foreground">Report a problem</Button>
        </ReportProblem>
      </div>
    </div>
  );
}
