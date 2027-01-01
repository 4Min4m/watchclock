# Handoff update — 2027-01-01 (d): Report a problem

Follows `handoff-update-2027-01-01c.md` (live since #21).

## What changed
- **Users:** "Report a problem" in the public footer, Settings, the 404 page and the crash screen
  (`ReportProblem.tsx`; it must not use app providers, the crash screen renders outside them).
  Signed-out visitors get the contact email instead of a form.
- **Admins:** Admin → Moderation starts with "Messages from users" (open / resolved). The Overview
  card shows the open count, and the weekly health check warns while messages are open.
- **Database:** `app_feedback`, `admin_list_feedback`, `admin_resolve_feedback`; `export_my_data()`
  also returns the caller's own messages. 5 messages per user per hour. Test `16_user_feedback.sql`.
- **Privacy:** says what a message stores.

- **Navigation fix (follow-up):** phones had no link to Settings, Profile, Import, Sign out or Admin.
  `AppHeader` now has a phone top bar with an account menu, which also holds "Report a problem"; on
  desktop it is in the sidebar.

## Deploy order
1. SQL: `supabase/sql/2027-01-01_user_feedback.sql` (before merging: the page and the weekly health
   check both read the new table).
2. Squash-merge. No edge functions, no cron.

## Limits
- Admins can't answer inside the app; users are invited to leave an email address in the message.
