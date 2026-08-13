# Restoring a WatchClock backup — VERIFIED procedure

Prerequisites: `age`, `postgresql-client-16`, your age PRIVATE key
(`backup_key.txt` — kept OFF GitHub, e.g. in a password manager).

1. Download the asset from the GitHub release:
   gh release download backup-<timestamp> --pattern '*.age'

2. Decrypt + restore into a target database:
   age -d -i backup_key.txt watchclock-<timestamp>.dump.gz.age \
     | gunzip \
     | pg_restore --clean --if-exists --no-owner -d "<TARGET_DATABASE_URL>"

3. Verify (counts should match what you expect):
   psql "<TARGET_DATABASE_URL>" -c "select count(*) from shows;"
   psql "<TARGET_DATABASE_URL>" -c "select count(*) from auth.users;"

Notes:
- Restore into a FRESH project/database first to validate before ever
  touching production. --clean drops objects, so never rehearse on prod.
- The `auth` schema restores too, so users/sessions come back intact.
- If restoring to a brand-new Supabase project, create the `auth` schema
  shell first if pg_restore complains it's missing: `create schema auth;`
