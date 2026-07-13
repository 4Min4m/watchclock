import * as React from "react";

const MOBILE_BREAKPOINT = 768;

/**
 * Returns true when the viewport is below the mobile breakpoint.
 *
 * Starts as `undefined` and resolves after mount — this is deliberate. Reading
 * window.innerWidth during the initial render would break SSR (no window on the
 * server) and cause a hydration mismatch. Callers get a boolean because we
 * coerce with `!!` on return.
 */
export function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined);

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);

    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    };

    mql.addEventListener("change", onChange);
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);

    return () => mql.removeEventListener("change", onChange);
  }, []);

  return !!isMobile;
}