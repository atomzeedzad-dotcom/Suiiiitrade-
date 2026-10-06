# Notifications

Last verified: 2026-09-27

## Channels

- LINE Messaging API
- Facebook Messenger

Both channels use the same content builders where possible. Delivery records are channel-specific.

## User commands

| Command | Meaning |
|---|---|
| เริ่ม, START | Enable messages |
| หยุด | Disable messages |
| MORNING, ข่าวเช้า | Morning brief |
| PORTFOLIO | News for portfolio holdings |
| WATCHLIST | News for saved watchlist |
| AAPL, ข่าว AAPL, NEWS AAPL | Latest detailed ticker news |

Messenger also accepts ต่อ and เปิด to resume. Bare symbols can include supported exchange suffixes such as PTT.BK.

## Content behavior

- Morning brief has 10 stories split into two messages of 5 stories.
- Ticker command returns one recent, detailed story when content is available.
- Portfolio and watchlist commands use saved user data.
- Keep LINE and Messenger detail level and ordering aligned.
- Do not send a setup acknowledgement before every requested story. Send the requested content directly after the channel is linked and enabled.

## Defaults

- Timezone: Asia/Bangkok.
- Morning digest: 08:00.
- Quiet hours: 22:00 to 07:00.
- Daily maximum: 10.
- Maximum watchlist size: 100.
- Vercel cron calls /api/notify/run at 01:00 UTC, which is 08:00 Bangkok.

## LINE flow

- User logs into the web app first.
- /api/line/authorize starts LINE Login linking.
- /api/line/callback completes the link.
- /api/line/webhook receives Messaging API events and validates the channel signature.
- The Messaging API webhook URL is the public production /api/line/webhook endpoint.
- LINE Login callback URL belongs in the LINE Login channel, not the Messaging API webhook field.

## Messenger flow

- The web app creates a short pairing code through /api/messenger/link-code.
- The user sends that code to the Facebook page.
- The webhook records the page-scoped user ID link.
- Messenger has a 24-hour messaging-window constraint after user interaction.

## Persistence

Supabase stores settings, watchlist, price rules, outbox, job runs, job lock, channel links, OAuth states, pairing codes, and delivery records.

## Important routes

- Settings: GET and PUT /api/notify/settings
- Watchlist: /api/notify/watchlist
- Rules: /api/notify/rules
- History: GET /api/notify/history
- Test: POST /api/notify/test
- Job: GET or POST /api/notify/run
- Operations: GET /api/notify/ops
- LINE: /api/line/link, authorize, callback, webhook, test
- Messenger: /api/messenger/link, link-code, webhook

