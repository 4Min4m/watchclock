// Smoke tests against a local Supabase stack (`supabase start`) and the Vite dev server.
// CI: .github/workflows/ci.yml, job e2e. Locally: supabase start, e2e/setup-db.sh <dump>,
// then VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY from `supabase status` and `npx playwright test`.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://127.0.0.1:8080",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // The production build, served like Vercel does (scripts/serve-build.mjs) — not `npm run dev`,
    // which hides bundling-only bugs. E2E_DEV=1 uses the dev server for quick local iteration.
    command: process.env.E2E_DEV
      ? "npm run dev -- --host 127.0.0.1"
      : "NITRO_PRESET=vercel npm run build && node scripts/serve-build.mjs",
    url: "http://127.0.0.1:8080/login",
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
  },
});
