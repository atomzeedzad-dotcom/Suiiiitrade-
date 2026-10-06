# Authentication and Database

Last verified: 2026-09-27

## Authentication

- index.html uses Supabase authentication for the current browser login flow.
- API authentication middleware verifies Supabase access tokens and JWKS.
- Legacy local account and MySQL paths still exist for compatibility and controlled fallback.
- Production features that require persistence must not silently fall back to memory.
- Never document or expose the Supabase URL, anonymous key, service key, JWT, or user token values.

## Storage map

| Data | Storage |
|---|---|
| Browser identity and sessions | Supabase Auth |
| Notification settings | notification_settings |
| Watchlist | notification_watchlist |
| Price alerts | price_alert_rules |
| Pending sends | notification_outbox |
| Job status and lock | notification_job_runs, notification_job_lock |
| LINE link and OAuth state | line_links, line_oauth_states |
| Messenger pairing and link | messenger_pairing_codes, messenger_links |
| Delivery deduplication | notification_deliveries |
| Provider caches | Supabase cache tables used by services |
| Legacy users and holdings | database.sql MySQL schema |

## Data ownership

- User-owned tables use the authenticated user ID.
- LINE links have one active link per user.
- LINE OAuth states expire and are single-use.
- Messenger pairing codes expire and link a user to a page-scoped ID.
- Notification delivery keys prevent duplicate sends.
- RLS is enabled for the current notification tables.

## Schema workflow

- Read the matching supabase/*.sql file before changing a table.
- Prefer an additive migration.
- Keep service queries and constraints consistent.
- Verify production schema separately from local files.
- Do not put credentials or live row data in migration notes.

## Auth routes

Mounted under /api/auth:

- register
- login
- forgot-password
- reset-password
- google

User and portfolio routes include /api/profile and /api/portfolio. Read routes, controllers, models, and middleware before changing contracts.

