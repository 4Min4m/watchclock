import { Search } from "lucide-react";
import { useOpenSearch } from "@/components/layout/search-context";

/**
 * Desktop main-column header: global search only. The TV/Movies toggle moved
 * into the headers of the pages it actually affects (Up next, Library,
 * Browse), and the "Log a watch" button was removed — it duplicated Up next.
 * Hidden on mobile, where the centre tab of the bottom bar opens search.
 */
export function AppHeader() {
  const openSearch = useOpenSearch();
  return (
    <header className="hidden items-center border-b border-border px-7 py-[14px] md:flex">
      <button
        type="button"
        onClick={() => openSearch()}
        className="flex h-10 w-full max-w-xl items-center gap-2.5 rounded-[10px] border border-border bg-card px-3.5 text-left text-[13px] text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
      >
        <Search className="h-4 w-4 shrink-0" />
        <span className="flex-1 truncate">Search shows, movies and people…</span>
        <kbd className="rounded border border-border px-1.5 py-0.5 font-mono-labels text-[10px]">⌘K</kbd>
      </button>
    </header>
  );
}
