/**
 * Analytics consent (audit H7). Analytics may only start after an explicit "Allow"; no choice or
 * "Decline" means no analytics. The choice itself is stored in localStorage — strictly necessary
 * to remember it, so it needs no consent of its own. Storage is injectable for tests.
 */
export type AnalyticsConsent = "granted" | "denied" | null;
export const CONSENT_KEY = "wc-analytics-consent";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

function defaultStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null; // private mode / blocked storage: treat as no choice
  }
}

export function getConsent(storage: Storage | null = defaultStorage()): AnalyticsConsent {
  try {
    const v = storage?.getItem(CONSENT_KEY);
    return v === "granted" || v === "denied" ? v : null;
  } catch {
    return null;
  }
}

export function setConsent(value: "granted" | "denied", storage: Storage | null = defaultStorage()): void {
  try {
    storage?.setItem(CONSENT_KEY, value);
  } catch {
    // storage blocked: the choice lasts for this page only, analytics state still follows it
  }
}
