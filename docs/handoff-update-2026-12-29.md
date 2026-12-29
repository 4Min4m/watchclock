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
