# Handoff update — 2026-12-29: admin dashboard and simpler announcements

## What changed
- **/admin** now has three tabs: **Overview**, **Announcements**, **Moderation** (`?tab=announce` /
  `?tab=moderation` open a tab directly).
  - **Overview**:
    - users, new and active users (24h / 7d / 30d);
    - a 30-day chart of sign-ups and active users;
    - this week's activity, the most-watched titles, the newest users;
    - all-time totals, database size against the 500 MB limit, open reports.
    - "Active" leaves out TV Time imports, which back-fill old history.
  - **Announcements**:
    - write a post, optionally attach a show or movie, and see a live preview;
    - confirm ("Post to all N users?"), with Ctrl/⌘+Enter as a shortcut;
    - see a list of everything posted, with comment counts, and delete any of them.
  - **Moderation**: the existing report queue and suspensions, unchanged.
- **Admin** link: in the desktop sidebar, and as a card at the top of Settings (for phones).
  Admins only.
- Fixed: posting an announcement didn't refresh the feed. It invalidated a query key that didn't
  exist.

## Files
| File | What |
|---|---|
| `supabase/sql/2026-12-29_admin_dashboard.sql` | `get_admin_dashboard()`, `admin_list_global_posts()`, `delete_global_message()`. Admin-only, SECURITY DEFINER, never anon. |
| `supabase/tests/14_admin_dashboard.sql` | Exact numbers with 1,200+ users; imports excluded from "active"; non-admins and anon refused; delete can't touch a user's own feed card. |
| `src/routes/_app/admin.tsx`, `src/components/admin/*`, `src/lib/admin.ts` | The page. |
| `e2e/smoke.spec.ts` | Moderation test now also opens the dashboard, posts and deletes an announcement. |

`get_platform_telemetry()` is no longer used by the app. It is left in place (harmless, admin-only).

## Deploy order
1. **SQL:** run `supabase/sql/2026-12-29_admin_dashboard.sql` whole in the SQL editor. The last
   row should show `false` for all three `_anon` values.
2. **Frontend:** squash-merge the branch. (No edge functions or cron changes.)

---

# Update — 2026-12-31: Google's own sign-in button

**Why:** the redirect flow made Google say "to continue to rfjqxqpxaaiqchaqxmhp.supabase.co".
That address is not secret (it's in the public JS bundle; RLS protects the data), but it looks
untrustworthy.

**What:** `src/components/auth/GoogleSignInButton.tsx`.
- With `VITE_GOOGLE_CLIENT_ID` set, the login page shows Google's own button (Google Identity
  Services, popup). The ID token goes to `supabase.auth.signInWithIdToken()` with a nonce: SHA-256
  to Google, raw to Supabase. Google's popup names the site, not Supabase.
- Unset, or if Google's script doesn't load within 8 s (ad blockers, filtered networks), the old
  redirect button is used. So the merge is safe before any settings change.
- CSP allows `accounts.google.com/gsi/` (script, frame, style, connect).
- Tests: `src/lib/google-nonce.test.ts` and a CSP test.

**Verified:** in the production build, with Google's script and Supabase replaced by stand-ins
(this environment can't reach Google). Checked: the nonce matches, the token reaches Supabase as
`grant_type=id_token`, the redirect breadcrumb is honoured, the fallback works when the script is
blocked, and there are no CSP reports.
**Not verified:** the real Google popup and its wording. Check after deploy.

**Settings (owner):**
1. Google Cloud Console → APIs & Services → Credentials → the OAuth 2.0 Client ID Supabase uses →
   Authorized JavaScript origins: add `https://watchclockapp.vercel.app`. Keep the existing
   redirect URI; the fallback still uses it.
2. Supabase → Authentication → Sign In / Providers → Google: the same client ID must be in its
   Client IDs. Leave "Skip nonce checks" off.
3. Vercel → Environment Variables: `VITE_GOOGLE_CLIENT_ID` = that client ID (public, not a
   secret), then redeploy.
4. Optional: Google Cloud → OAuth consent screen / Branding: app name "WatchClock", logo, support email.
