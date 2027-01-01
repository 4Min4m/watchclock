import { useState } from "react";
import type { ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";

const STORAGE_PREFIX = "watchclock.tip.";

/**
 * `watchclock.tip.<id>` in localStorage — same naming convention as the
 * `watchclock.mode` key in `_app.tsx`. Dismissal is per-browser, not
 * per-account: there's no server round-trip, so a tip closed on desktop can
 * still show up on mobile. That's an intentional trade-off for a
 * low-stakes UI hint — not worth a table, a migration, or a synced setting.
 */
function isDismissed(id: string): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(STORAGE_PREFIX + id) === "1";
}

/**
 * A small, low-key contextual hint the user can permanently dismiss.
 *
 * Once closed it never reappears in that browser — there's no "show tips
 * again" setting on purpose, matching the "low-key" brief: these are
 * one-time nudges (e.g. mentioning import, or a feature a new page has),
 * not a persistent help system.
 *
 * Usage:
 *   <DismissibleTip id="dashboard-import-hint" icon={<Upload className="h-4 w-4" />}>
 *     Still have your TV Time export? <Link to="/import" className="underline underline-offset-2 hover:text-primary">
 *       Import your library
 *     </Link> in one step.
 *   </DismissibleTip>
 *
 * Each call site owns its own vertical spacing (margin), same as
 * PageHeader/SectionHeader — this component only renders its own box.
 */
export function DismissibleTip({
  id,
  icon,
  children,
  className = "",
}: {
  /** Unique per tip — becomes the localStorage key. Never reuse an id for a
   *  different message, or dismissing one will silently hide the other. */
  id: string;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [dismissed, setDismissed] = useState(() => isDismissed(id));

  const dismiss = () => {
    window.localStorage.setItem(STORAGE_PREFIX + id, "1");
    setDismissed(true);
  };

  return (
    <AnimatePresence initial={false}>
      {!dismissed && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
          className="overflow-hidden"
        >
          <div
            className={`flex items-start gap-3 rounded-2xl border border-primary/25 bg-primary/[0.04] px-4 py-3 ${className}`}
          >
            {icon && <span className="mt-0.5 shrink-0 text-primary">{icon}</span>}
            <div className="min-w-0 flex-1 text-sm leading-relaxed text-foreground/85">
              {children}
            </div>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Dismiss tip"
              className="shrink-0 rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
