// Main user flows against a real (local) Supabase: sign up, Browse, show page, mark watched,
// library status, TV Time import. One user, run in order.
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { zipSync, strToU8 } from "fflate";
import { gunzipSync } from "node:zlib";

const DB_URL = process.env.DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const sql = (q: string) =>
  execFileSync("psql", [DB_URL, "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).trim();

const email = `smoke+${Date.now()}@example.com`;
const password = "Smoke-test-password-1";
const me = `(select id from auth.users where email = '${email}')`;

test.describe.configure({ mode: "serial" });
let page: Page;

// Product analytics (src/lib/analytics.ts). CI builds with a dummy VITE_POSTHOG_KEY; this user
// chose "Allow" in the consent banner. Every request to PostHog is answered here, so nothing
// leaves the runner, and we keep what would have been sent: event names and the raw text.
//  - Routes are set on the browser CONTEXT: page-level routes miss PostHog's keepalive requests
//    after the first page load.
//  - PostHog drops events from browsers that look automated (HeadlessChrome user agent,
//    navigator.webdriver), so the test browser presents itself as a normal Chrome.
//  - Answers carry CORS headers, like the real PostHog, or the browser rejects them.
const sent: { events: string[]; raw: string[] } = { events: [], raw: [] };
const HUMAN_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};
function decodePosthog(body: Buffer | null): unknown[] {
  if (!body?.length) return [];
  let text: string;
  if (body[0] === 0x1f && body[1] === 0x8b) text = gunzipSync(body).toString("utf8"); // gzip
  else {
    text = body.toString("utf8");
    if (text.startsWith("data=")) text = Buffer.from(decodeURIComponent(text.slice(5)), "base64").toString("utf8");
  }
  sent.raw.push(text);
  const json = JSON.parse(text) as unknown;
  if (Array.isArray(json)) return json;
  const batch = (json as { batch?: unknown[] }).batch;
  return batch ?? [json];
}
/** Wait until PostHog was sent this event (it batches every few seconds). */
async function expectEvent(name: string) {
  await expect.poll(() => sent.events, { message: `analytics event ${name}` }).toContain(name);
}
async function humanContext(browser: Browser, consent: "granted" | null) {
  const context = await browser.newContext({ userAgent: HUMAN_UA });
  await context.addInitScript((c) => {
    if (c) localStorage.setItem("wc-analytics-consent", c);
    Object.defineProperty(navigator, "webdriver", { get: () => false });
    Object.defineProperty(navigator, "userAgentData", { get: () => undefined });
  }, consent);
  return context;
}

let context: BrowserContext;
test.beforeAll(async ({ browser }) => {
  context = await humanContext(browser, "granted");
  await context.route(/\.posthog\.com\//, async (route) => {
    try {
      for (const e of decodePosthog(route.request().postDataBuffer())) {
        const name = (e as { event?: string }).event;
        if (name) sent.events.push(name);
      }
    } catch {
      // config/flags requests and scripts: nothing to record
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: '{"status":1}', headers: CORS });
  });
  page = await context.newPage();
});
test.afterAll(async () => {
  await context.close();
});

test("signed out: Sign up and Sign in open different forms, and the name has no apostrophe", async ({ browser, request }) => {
  const visitor = await browser.newPage();
  await visitor.goto("/");
  const header = visitor.getByRole("banner");
  await header.getByRole("link", { name: "Sign up free" }).click();
  await expect(visitor.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await visitor.goto("/");
  await header.getByRole("link", { name: "Sign in" }).click();
  await expect(visitor.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await visitor.close();
  for (const path of ["/", "/about", "/discover", "/terms", "/privacy"]) {
    expect(await (await request.get(path)).text(), path).not.toMatch(/Watch(<[^>]+>)*('|&#x27;)/);
  }
});

test("sign up, confirm email, sign in", async () => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Create account" }).first().click(); // mode tab
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator('form button[type="submit"]').click();
  // A notice, not an error.
  await expect(page.getByRole("status").filter({ hasText: "Check your email to confirm your account" })).toBeVisible();

  // Production requires a confirmed email; the local stack does too. Confirm it directly.
  expect(sql(`update auth.users set email_confirmed_at = now() where email = '${email}' returning 1`)).toContain("1");
  expect(sql(`select count(*) from public.profiles where id = ${me}`)).toBe("1"); // sign-up trigger ran

  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expectEvent("sign_up_completed");
});

test("a new user with an empty library gets people to follow, on a phone too", async () => {
  // Someone active to suggest, and an announcement: with one in the feed it isn't "empty".
  sql(`insert into auth.users (id, email, aud, role) values ('00000000-0000-0000-0000-00000000e3e3', 'active-${Date.now()}@example.com', 'authenticated', 'authenticated') on conflict (id) do nothing`);
  sql(`update public.profiles set username = 'smoke_active', stat_episodes = 50 where id = '00000000-0000-0000-0000-00000000e3e3'`);
  sql(`insert into public.activities (actor_id, kind, is_global, metadata) values ('00000000-0000-0000-0000-00000000e3e3', 'posted_global', true, '{"text":"Hello everyone"}')`);
  await page.goto("/feed");
  await expect(page.getByText("Hello everyone")).toBeVisible();
  const suggestion = page.getByText("50 episodes watched").filter({ visible: true });
  await expect(suggestion).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(suggestion).toHaveCount(1);
  await page.setViewportSize({ width: 1280, height: 720 });
  sql(`delete from public.activities where actor_id = '00000000-0000-0000-0000-00000000e3e3'`);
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
  await expectEvent("watchlist_item_added");
  await expectEvent("season_marked_watched");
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

test("Browse cards: save and mark watched without opening the title, and undo", async () => {
  sql(`insert into public.shows (name, type, tmdb_id, status, needs_enrichment, poster_path) values ('Quick Tick Show', 'tv', 999777, 'Ended', false, '/x.jpg') on conflict do nothing`);
  const id = sql(`select id from public.shows where tmdb_id = 999777`);
  sql(`insert into public.episodes (show_id, season_number, episode_number, air_date) select ${id}, 1, g, '2020-01-01' from generate_series(1, 4) g on conflict do nothing`);
  const status = () => sql(`select coalesce(max(status::text), 'none') from public.watchlist_items where user_id = ${me} and show_id = ${id}`);
  await page.goto("/shows");
  // Browse hides library titles whenever it loads, so let the filter finish before saving.
  const filtered = page.waitForResponse((r) => r.url().includes("browse_catalog") && !!r.request().postData()?.includes("Quick Tick"));
  await page.getByPlaceholder("Filter these shows…").fill("Quick Tick");
  await filtered;

  const save = page.getByRole("button", { name: "Save Quick Tick Show to watchlist" });
  await save.click();
  await expect(save).toHaveAttribute("aria-pressed", "true");
  expect(status()).toBe("plan_to_watch");

  await page.getByRole("button", { name: "Mark Quick Tick Show watched" }).click();
  await expect(page.getByText("Watched Quick Tick Show: 4 episodes")).toBeVisible();
  expect(status()).toBe("completed");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(status).toBe("plan_to_watch");
  await expect(page).toHaveURL(/\/shows(\?|$)/); // never left Browse

  await save.click();
  await expect.poll(status).toBe("none");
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
  await expectEvent("import_started");
  await expectEvent("import_completed");
});

test("analytics: events reach PostHog only after consent, without personal data", async ({ browser }) => {
  // Everything this user did was sent as a short list of named events...
  expect(sent.events).toEqual(expect.arrayContaining(["$pageview", "$identify"]));
  // ...and nothing sent contains their email address.
  expect(sent.raw.join("\n")).not.toContain(email);

  // A visitor who hasn't chosen yet sees the banner and sends nothing at all.
  const visitorContext = await humanContext(browser, null);
  let visitorRequests = 0;
  await visitorContext.route(/\.posthog\.com\//, async (route) => {
    visitorRequests += 1;
    await route.fulfill({ status: 200, body: "{}", headers: CORS });
  });
  const visitor = await visitorContext.newPage();
  await visitor.goto("/", { waitUntil: "networkidle" });
  await expect(visitor.getByRole("dialog", { name: "Analytics consent" })).toBeVisible();
  await visitor.waitForTimeout(4000); // longer than PostHog's batch interval
  expect(visitorRequests).toBe(0);
  await visitorContext.close();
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

test("import: the loose CSV files from an unzipped export work too", async () => {
  const v2 =
    "key,s_id,series_name,s_no,ep_no,season_number,episode_number,created_at,is_followed\n" +
    "user-series-999003,999003,Loose CSV Show,,,,,2024-01-01 10:00:00,true\n" +
    "watch-episode-999003-1-1,999003,Loose CSV Show,1,1,,,2024-01-01 20:00:00,\n" +
    "watch-episode-999003-1-2,999003,Loose CSV Show,,,1,2,2024-01-08 20:00:00,\n";
  const v1 =
    "type,entity_type,movie_name,release_date,created_at\n" +
    "watch,movie,Loose Movie,2018-05-01,2024-02-01 21:00:00\n" +
    "towatch,movie,Unseen Movie,2019-05-01,2024-02-01 21:00:00\n";
  await page.goto("/import");
  const input = page.locator('input[type="file"]');
  await input.setInputFiles({ name: "holiday.jpg", mimeType: "image/jpeg", buffer: Buffer.from("x") });
  await expect(page.getByText(`"holiday.jpg" isn't a .zip or .csv file`)).toBeVisible();
  await input.setInputFiles([
    { name: "tracking-prod-records-v2.csv", mimeType: "text/csv", buffer: Buffer.from(v2) },
    { name: "tracking-prod-records.csv", mimeType: "text/csv", buffer: Buffer.from(v1) },
  ]);
  await expect(page.getByText("2 files")).toBeVisible();
  await page.getByRole("button", { name: "Start import" }).click();
  await expect(page.getByRole("button", { name: "Import another" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("3 watch events").first()).toBeVisible();
  expect(sql(`select status from public.import_jobs where user_id = ${me} order by created_at desc limit 1`)).toBe("completed");
  expect(sql(`select count(*) from public.user_movie_watches w join public.shows s on s.id = w.show_id
              where w.user_id = ${me} and s.name like 'Unseen Movie%'`)).toBe("0");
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

test("moderation and admin: block and report a profile, admin clears it, sees the dashboard, posts and deletes an announcement", async () => {
  // A second user, created the way sign-up does (the trigger makes the profile).
  sql(`insert into auth.users (id, email, aud, role) values ('00000000-0000-0000-0000-00000000e2e2', 'other-${Date.now()}@example.com', 'authenticated', 'authenticated') on conflict (id) do nothing`);
  sql(`update public.profiles set username = 'smoke_other', bio = 'Buy followers at example.com' where id = '00000000-0000-0000-0000-00000000e2e2'`);

  await page.goto("/u/smoke_other");
  page.once("dialog", (d) => d.accept()); // "Block @smoke_other?"
  await page.getByRole("button", { name: "Block" }).click();
  await expect(page.getByRole("button", { name: "Unblock" })).toBeVisible();
  expect(sql(`select count(*) from public.user_blocks where blocker_id = ${me}`)).toBe("1");

  await page.getByRole("button", { name: "Report", exact: true }).click();
  await page.getByLabel("Spam or advertising").check();
  await page.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByText("we'll take a look")).toBeVisible();
  expect(sql(`select reason || '|' || status from public.content_reports where reporter_id = ${me}`)).toBe("spam|open");

  // Make this user an admin; the queue shows the report and "Clear profile" removes the bio.
  sql(`insert into public.platform_admins (user_id) select ${me} on conflict do nothing`);
  await page.goto("/admin?tab=moderation");
  await expect(page.getByText("Buy followers at example.com")).toBeVisible();
  await page.getByRole("button", { name: "Clear profile" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Clear profile" }).click();
  await expect(page.getByText("No open reports.")).toBeVisible();
  expect(sql(`select coalesce(bio, '(null)') from public.profiles where id = '00000000-0000-0000-0000-00000000e2e2'`)).toBe("(null)");

  // Overview: the dashboard RPC answers for an admin (2026-12-29_admin_dashboard.sql).
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(page.getByText("New this week")).toBeVisible();
  await expect(page.getByText("Most watched this week")).toBeVisible();

  // Announcements: write, preview, confirm, post; then delete it again.
  await page.getByRole("tab", { name: "Announcements" }).click();
  await page.getByPlaceholder(/What's new/).fill("Welcome to the WatchClock beta!");
  await expect(page.getByText("Preview")).toBeVisible();
  await page.getByRole("button", { name: "Post to everyone" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.getByText("Posted to everyone's feed")).toBeVisible();
  expect(sql(`select metadata->>'text' from public.activities where is_global order by id desc limit 1`)).toBe("Welcome to the WatchClock beta!");
  const before = Number(sql(`select count(*) from public.activities where kind = 'posted_global'`));
  await page.getByRole("button", { name: "Delete announcement" }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Announcement deleted")).toBeVisible();
  expect(Number(sql(`select count(*) from public.activities where kind = 'posted_global'`))).toBe(before - 1);
});

test("an outage says so instead of showing an empty library, and Try again recovers", async () => {
  await page.route("**/rest/v1/**", (r) => r.fulfill({ status: 503, body: "Service Unavailable" }));
  await page.goto("/watchlist");
  await expect(page.getByText("Couldn't load your library")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Your shows and history are safe")).toBeVisible();
  await expect(page.getByText("0 titles tracked")).toHaveCount(0);
  await page.unroute("**/rest/v1/**");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText(/titles? tracked/)).toBeVisible();
});

test("offline: the installed app opens its own offline page, and loads again when connected", async ({ browser }) => {
  const context = await browser.newContext();
  const visitor = await context.newPage();
  await visitor.goto("/terms");
  await visitor.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await visitor.goto("/about");
  await expect(visitor.getByRole("heading", { name: "You're offline" })).toBeVisible();
  await context.setOffline(false);
  await expect(visitor.getByRole("heading", { name: "Common questions" })).toBeVisible();
  await context.close();
});

test("report a problem: a user writes, the admin reads it in Moderation and resolves it", async ({ browser }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Write a message" }).click();
  await page.getByLabel("What went wrong?").fill("The calendar shows the wrong day");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Message sent")).toBeVisible();
  expect(sql(`select message || '|' || page from public.app_feedback where user_id = ${me}`)).toBe("The calendar shows the wrong day|/settings");

  // The admin test above made this user an admin.
  await page.goto("/admin?tab=moderation");
  await expect(page.getByText("The calendar shows the wrong day")).toBeVisible();
  await page.getByRole("button", { name: "Mark resolved" }).click();
  await expect(page.getByText("No open messages.")).toBeVisible();
  expect(sql(`select count(*) from public.app_feedback where resolved_at is not null and resolved_by = ${me}`)).toBe("1");

  // Phones reach Settings, Sign out and the form through the account menu.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Account menu" }).click();
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Report a problem" }).click();
  await expect(page.getByLabel("What went wrong?")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await page.waitForURL(/\/settings/);
  await page.setViewportSize({ width: 1280, height: 720 });

  // Signed out: the email address instead of a form.
  const visitor = await browser.newPage();
  await visitor.goto("/");
  await visitor.getByRole("button", { name: "Report a problem" }).click();
  await expect(visitor.getByRole("dialog").getByRole("link", { name: /@/ })).toBeVisible();
  await visitor.close();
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

  const tracker = await request.get("/tv-show-tracker");
  expect(tracker.status()).toBe(200);
  expect(await tracker.text()).toContain("Moving from TV Time?");

  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.headers()["content-type"]).toContain("application/xml");
  const xml = await sitemap.text();
  expect(xml).toContain(`/title/${id}-smoke-test-show</loc>`);
  expect(xml).toContain("/tv-show-tracker</loc>");
  expect(xml).not.toContain("/u/"); // profiles aren't listed

  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /settings");
  expect(robots).toMatch(/Sitemap: https?:\/\/\S+\/sitemap\.xml/);
});

test("signed in: opening the site lands on the dashboard; signed out: the landing page", async ({ request }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/dashboard/);
  const html = await (await request.get("/")).text(); // no session: what crawlers get
  expect(html).toContain("up next."); // a landing-page heading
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
