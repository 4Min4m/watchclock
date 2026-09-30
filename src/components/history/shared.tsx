import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isSameDay, parseISO } from "date-fns";

export const PAGE_SIZE = 50;

export function HistorySkeleton() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-20 animate-pulse rounded-2xl bg-muted" />
      ))}
    </div>
  );
}

export function LoadMore({
  shown,
  total,
  hasNext,
  fetching,
  onMore,
}: {
  shown: number;
  total: number;
  hasNext: boolean;
  fetching: boolean;
  onMore: () => void;
}) {
  return (
    <div className="mt-2 flex flex-col items-center gap-2">
      <div className="text-xs text-muted-foreground">
        Showing {shown} of {total} watch events
      </div>
      {hasNext && (
        <Button variant="outline" onClick={onMore} disabled={fetching}>
          {fetching ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
          Load {Math.min(PAGE_SIZE, total - shown)} more
        </Button>
      )}
    </div>
  );
}

export function groupByDay<T extends { watched_at: string }>(rows: T[]) {
  const out: Array<{ day: Date; rows: T[] }> = [];
  for (const r of rows) {
    const d = parseISO(r.watched_at);
    const last = out[out.length - 1];
    if (last && isSameDay(last.day, d)) last.rows.push(r);
    else out.push({ day: d, rows: [r] });
  }
  return out;
}
