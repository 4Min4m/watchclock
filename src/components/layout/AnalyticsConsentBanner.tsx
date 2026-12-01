import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { analyticsAvailable, denyAnalytics, grantAnalytics } from "@/lib/analytics";
import { getConsent } from "@/lib/consent";

/**
 * Opt-in analytics banner (audit H7). Shown only when analytics is configured and the visitor
 * hasn't chosen yet; nothing is tracked until "Allow". Client-only: rendered after mount so the
 * server HTML never depends on localStorage.
 */
export function AnalyticsConsentBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    setShow(analyticsAvailable() && getConsent() === null);
  }, []);
  if (!show) return null;

  return (
    <div
      role="dialog"
      aria-label="Analytics consent"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-xl rounded-2xl border border-border bg-card p-4 shadow-lg sm:inset-x-6"
    >
      <p className="text-sm text-muted-foreground">
        Can we use anonymous usage analytics to see which features help? No ads, no tracking on other
        sites, and nothing is sent unless you allow it. You can change this anytime in Settings.{" "}
        <Link to="/privacy" className="underline hover:text-foreground">Privacy policy</Link>
      </p>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => { denyAnalytics(); setShow(false); }}>
          Decline
        </Button>
        <Button size="sm" onClick={() => { grantAnalytics(); setShow(false); }}>
          Allow
        </Button>
      </div>
    </div>
  );
}
