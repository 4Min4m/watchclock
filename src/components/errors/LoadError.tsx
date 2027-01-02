import { useQueryClient } from "@tanstack/react-query";
import { CloudOff, RotateCw } from "lucide-react";
import { ReportProblem } from "@/components/moderation/ReportProblem";
import { Button } from "@/components/ui/button";
import { isServiceError } from "@/lib/load-error";

/**
 * Shown in place of a list or page that couldn't load (see loadFailed). `what` completes
 * "Couldn't load …". Also loads again by itself when the connection or the tab comes back.
 */
export function LoadError({ what, error, className = "" }: {
  what: string; error?: unknown; className?: string;
}) {
  const qc = useQueryClient();
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  const down = !offline && isServiceError(error);

  return (
    <div role="alert" className={`rounded-2xl border border-border bg-card p-8 text-center ${className}`}>
      <CloudOff className="mx-auto h-7 w-7 text-primary" aria-hidden="true" />
      <h2 className="mt-3 text-lg font-semibold">
        {offline ? "You're offline" : `Couldn't load ${what}`}
      </h2>
      <p className="mx-auto mt-1.5 max-w-sm text-sm text-muted-foreground">
        {offline
          ? "Check your connection. This page loads as soon as you're back online."
          : down
            ? "WatchClock isn't responding right now. Your shows and history are safe. Please try again in a few minutes."
            : "Something went wrong on our side. Your shows and history are safe."}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {/* Everything on screen that has nothing to show, not just this block. */}
        <Button onClick={() => qc.refetchQueries({ type: "active", predicate: (q) => q.state.data === undefined })}>
          <RotateCw className="mr-1.5 h-4 w-4" /> Try again
        </Button>
        {!offline && (
          <ReportProblem>
            <Button variant="ghost">Report a problem</Button>
          </ReportProblem>
        )}
      </div>
    </div>
  );
}
