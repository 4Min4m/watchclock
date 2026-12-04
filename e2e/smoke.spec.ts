// Main user flows against a real (local) Supabase: sign up, Browse, show page, mark watched,
// library status, TV Time import. One user, run in order.
import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { zipSync, strToU8 } from "fflate";

const DB_URL = process.env.DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const sql = (q: string) =>
  execFileSync("psql", [DB_URL, "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).trim();

const email = `smoke+${Date.now()}@example.com`;
const password = "Smoke-test-password-1";
const me = `(select id from auth.users where email = '${email}')`;

test.describe.configure({ mode: "serial" });
let page: Page;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
});
test.afterAll(async () => {
  await page.close();
});

test("sign up, confirm email, sign in", async () => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Create account" }).first().click(); // mode tab
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByText("Check your email to confirm your account")).toBeVisible();

  // Production requires a confirmed email; the local stack does too. Confirm it directly.
  expect(sql(`update auth.users set email_confirmed_at = now() where email = '${email}' returning 1`)).toContain("1");
  expect(sql(`select count(*) from public.profiles where id = ${me}`)).toBe("1"); // sign-up trigger ran

  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard/);
});

test("Browse finds a catalog title and opens its page", async () => {
  await page.goto("/shows");
  await page.getByPlaceholder("Filter these shows…").fill("Smoke Test");
  await page.getByText("Smoke Test Show").first().click();
  await expect(page).toHaveURL(/\/shows\/.+/);
  await expect(page.getByRole("heading", { name: "Smoke Test Show" })).toBeVisible();
});

test("add to library and mark a season watched", async () => {
  await page.getByRole("button", { name: "Mark as watching" }).click();
  await expect(page.getByRole("button", { name: /^Watching/ })).toBeVisible();

  await page.getByRole("button", { name: "Mark 3 watched" }).click();
  await expect(page.getByText("3 / 3 watched")).toBeVisible();

  // Stats triggers in the real stack: 3 episodes x 30 min.
  await expect
    .poll(() => sql(`select stat_episodes || '/' || stat_minutes from public.profiles where id = ${me}`))
    .toBe("3/90");
});

test("library status change shows in the library", async () => {
  await page.getByRole("button", { name: /^Watching/ }).click();
  await page.getByRole("menuitem", { name: "On hold" }).click();
  await expect(page.getByRole("button", { name: /^On hold/ })).toBeVisible();
  expect(sql(`select status from public.watchlist_items where user_id = ${me}`)).toBe("on_hold");

  // The library opens on the "Watching" filter (by design); an on-hold show is under "All".
  await page.goto("/watchlist?filter=all");
  await expect(page.getByText("Smoke Test Show").first()).toBeVisible();
});

test("TV Time import runs to completion", async () => {
  const csv =
    "tv_show_id,tv_show_name,episode_id,episode_season_number,episode_number,watched_at\n" +
    "999002,Imported Smoke Show,1,1,1,2024-01-01 20:00:00\n" +
    "999002,Imported Smoke Show,2,1,2,2024-01-08 20:00:00\n" +
    "999002,Imported Smoke Show,3,1,3,2024-01-15 20:00:00\n";
  // A movie in the tracking-records layout (entity_type/entity_id): saved on the FIRST import (audit H4).
  const tracking =
    "entity_type,entity_id,movie_name,created_at\n" +
    "movie,880001,Smoke Test Movie (2019),2024-02-01 21:00:00\n";
  const zip = Buffer.from(zipSync({ "seen_episode.csv": strToU8(csv), "tracking-prod-records.csv": strToU8(tracking) }));

  await page.goto("/import");
  await page.locator('input[type="file"]').setInputFiles({ name: "tvtime-export.zip", mimeType: "application/zip", buffer: zip });
  await page.getByRole("button", { name: "Start import" }).click();
  await expect(page.getByRole("button", { name: "Import another" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("4 watch events").first()).toBeVisible();

  expect(sql(`select status from public.import_jobs where user_id = ${me} order by created_at desc limit 1`)).toBe("completed");
  expect(sql(`select count(*) from public.user_watch_history where user_id = ${me} and source = 'tvtime_import'`)).toBe("3");
  expect(sql(`select s.type || '|' || s.name from public.user_movie_watches w join public.shows s on s.id = w.show_id
              where w.user_id = ${me}`)).toBe("movie|Smoke Test Movie (2019)");
  expect(sql(`select stat_movies from public.profiles where id = ${me}`)).toBe("1");
});

test("Settings: download my data", async () => {
  await page.goto("/settings");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download my data" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^watchclock-export-\d{4}-\d{2}-\d{2}\.json$/);
  const chunks: Buffer[] = [];
  for await (const c of await download.createReadStream()) chunks.push(c as Buffer);
  const doc = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  expect(doc.format).toBe("watchclock-export-v1");
  expect(doc.email).toBe(email);
  // 3 episodes marked watched on the show page + 3 imported; 1 imported movie.
  expect(doc.watch_history.length).toBe(6);
  expect(doc.movie_watches.map((m: { movie: string }) => m.movie)).toEqual(["Smoke Test Movie (2019)"]);
});

test("security headers on pages (audit M3)", async ({ request }) => {
  const res = await request.get("/terms");
  const h = res.headers();
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(h["strict-transport-security"]).toContain("max-age=");
  const csp = h["content-security-policy"] ?? h["content-security-policy-report-only"];
  expect(csp).toContain("frame-ancestors 'none'");
});

test("moderation: block and report a profile, admin clears it and posts an announcement (audit M6)", async () => {
  // A second user, created the way sign-up does (the trigger makes the profile).
  sql(`insert into auth.users (id, email, aud, role) values ('00000000-0000-0000-0000-00000000e2e2', 'other-${Date.now()}@example.com', 'authenticated', 'authenticated') on conflict (id) do nothing`);
  sql(`update public.profiles set username = 'smoke_other', bio = 'Buy followers at example.com' where id = '00000000-0000-0000-0000-00000000e2e2'`);

  await page.goto("/u/smoke_other");
  page.once("dialog", (d) => d.accept()); // "Block @smoke_other?"
  await page.getByRole("button", { name: "Block" }).click();
  await expect(page.getByRole("button", { name: "Unblock" })).toBeVisible();
  expect(sql(`select count(*) from public.user_blocks where blocker_id = ${me}`)).toBe("1");

  await page.getByRole("button", { name: "Report" }).click();
  await page.getByLabel("Spam or advertising").check();
  await page.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByText("we'll take a look")).toBeVisible();
  expect(sql(`select reason || '|' || status from public.content_reports where reporter_id = ${me}`)).toBe("spam|open");

  // Make this user an admin; the queue shows the report and "Clear profile" removes the bio.
  sql(`insert into public.platform_admins (user_id) select ${me} on conflict do nothing`);
  await page.goto("/admin");
  await expect(page.getByText("Buy followers at example.com")).toBeVisible();
  await page.getByRole("button", { name: "Clear profile" }).click();
  await expect(page.getByText("No open reports.")).toBeVisible();
  expect(sql(`select coalesce(bio, '(null)') from public.profiles where id = '00000000-0000-0000-0000-00000000e2e2'`)).toBe("(null)");

  await page.getByPlaceholder(/Shown to every user/).fill("Welcome to the WatchClock beta!");
  await page.getByRole("button", { name: "Post to everyone" }).click();
  await expect(page.getByText("Announcement posted")).toBeVisible();
  expect(sql(`select metadata->>'text' from public.activities where is_global order by id desc limit 1`)).toBe("Welcome to the WatchClock beta!");
});

test("public pages are server-rendered for crawlers: title, profile, sitemap, robots (audit M9)", async ({ request }) => {
  // Plain HTTP, no JavaScript — what a search engine or link preview gets.
  const id = sql(`select id from public.shows where tmdb_id = 999001 and type = 'tv'`);
  const title = await request.get(`/title/${id}-smoke-test-show`);
  expect(title.status()).toBe(200);
  const html = await title.text();
  expect(html).toContain("Smoke Test Show</h1>");
  expect(html).toContain("A show that exists only in the smoke tests.");
  expect(html).toContain('"@type":"TVSeries"');
  expect(html).toMatch(new RegExp(`<link rel="canonical" href="[^"]+/title/${id}-smoke-test-show"`));

  const missing = await request.get("/title/987654321-nope");
  expect(missing.status()).toBe(404);
  expect(await missing.text()).toContain("noindex");

  // The second user from the moderation test; signed-out view.
  const profile = await (await request.get("/u/smoke_other")).text();
  expect(profile).toContain("@smoke_other");
  expect(profile).toContain('rel="canonical"');
  expect(profile).not.toContain("noindex");

  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.headers()["content-type"]).toContain("application/xml");
  const xml = await sitemap.text();
  expect(xml).toContain(`/title/${id}-smoke-test-show</loc>`);
  expect(xml).not.toContain("/u/"); // profiles aren't listed

  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /settings");
  expect(robots).toMatch(/Sitemap: https?:\/\/\S+\/sitemap\.xml/);
});

test("signed in: opening the site lands on the dashboard; signed out: the landing page", async ({ request }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/dashboard/);
  const html = await (await request.get("/")).text(); // no session: what crawlers get
  expect(html).toContain("One file. Your whole library, back."); // a landing-page heading
});

test("no Content-Security-Policy violations on public and signed-in pages (audit M3)", async ({ browser }) => {
  // The CSP is report-only, so a violation breaks nothing visibly — it shows up as a Sentry email.
  // This catches it first. Calls to the local Supabase API are excluded: production's policy
  // allows *.supabase.co, the local stack is 127.0.0.1.
  const supabaseUrl = process.env.VITE_SUPABASE_URL ?? "http://127.0.0.1:54321";
  const collect = async (p: Page) =>
    (await p.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).filter((v) => !v.includes(new URL(supabaseUrl).host));
  const init = () => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) =>
      (window as unknown as { __csp: string[] }).__csp.push(`${location.pathname} ${e.violatedDirective} ${e.blockedURI}`));
  };
  const visitor = await browser.newPage();
  await visitor.addInitScript(init);
  for (const path of ["/", "/about", "/discover", "/login", "/terms"]) {
    await visitor.goto(path, { waitUntil: "networkidle" });
    expect(await collect(visitor), path).toEqual([]);
  }
  await visitor.close();

  await page.addInitScript(init); // the signed-in user from the first test
  for (const path of ["/dashboard", "/settings"]) {
    await page.goto(path, { waitUntil: "networkidle" });
    expect(await collect(page), path).toEqual([]);
  }
});
