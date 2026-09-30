import { Check } from "lucide-react";
import { ModeToggle } from "@/components/layout/ModeToggle";
import { UniversalSearch } from "@/components/layout/UniversalSearch";

/**
 * The desktop main-column header. The TV/Movies segmented control and global
 * search moved here from the rail, and the primary "Log a watch" action lives
 * on the right. Hidden on mobile, where those roles are covered by the bottom
 * tab bar (Log) and each page's own compact header (search).
 */
export function AppHeader({ onLogOpen }: { onLogOpen: () => void }) {
  return (
    <header className="hidden items-center gap-3 border-b border-border px-7 py-[18px] md:flex">
      <ModeToggle />
      <div className="min-w-0 flex-1">
        <UniversalSearch />
      </div>
      <button
        type="button"
        onClick={onLogOpen}
        className="flex h-9 shrink-0 items-center gap-2 rounded-[10px] bg-primary px-4 text-[13px] font-bold text-primary-foreground transition-colors hover:bg-[#E3B765]"
      >
        <Check className="h-4 w-4" />
        Log a watch
      </button>
    </header>
  );
}
