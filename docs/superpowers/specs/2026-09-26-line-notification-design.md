# LINE notification channel design

## Goal

Add LINE as a notification channel to Portfolio Pro. A signed-in user connects by authorizing LINE Login; they do not copy a pairing code. The existing notification rules, Watchlist, price alerts, daily cap, quiet hours, and outbox remain the source of notification decisions.

## User flow

1. The user signs in to Portfolio Pro and clicks **Connect LINE** in profile settings.
2. The server starts LINE Login with a one-time, short-lived state bound to that Portfolio Pro user.
3. LINE returns to the callback after consent. The server verifies the callback and stores the LINE user ID in `line_links`.
4. The web UI displays **Connected** and opens the Official Account add-friend link when the account has not yet followed it.
5. The user adds the Portfolio Pro Official Account as a friend. LINE's signed webhook marks the link as ready to receive messages.
6. The existing notification job sends eligible outbox rows to every enabled delivery channel. A failed LINE delivery is recorded per channel without losing the Messenger delivery record.

## Architecture

### LINE service

`services/line.js` owns:

- creating a signed OAuth state and LINE Login URL;
- exchanging the authorization code and verifying the ID token;
- validating `x-line-signature` before handling webhooks;
- recording follow, unfollow, and message events;
- sending push messages through the LINE Messaging API.

The service receives configuration only from server environment variables:

- `LINE_LOGIN_CHANNEL_ID`
- `LINE_LOGIN_CHANNEL_SECRET`
- `LINE_MESSAGING_CHANNEL_ACCESS_TOKEN`
- `LINE_MESSAGING_CHANNEL_SECRET`
- `LINE_ADD_FRIEND_URL`

No credential is returned to the browser or stored in source control.

### API

- `GET /api/line/link` returns connection and friend status for the authenticated user.
- `GET /api/line/authorize` creates state and redirects to LINE Login.
- `GET /api/line/callback` validates the state and completes the link.
- `DELETE /api/line/link` disconnects the authenticated user.
- `POST /api/line/webhook` validates LINE's signature and processes follow/unfollow events.

### Storage

Add `line_links` keyed by Portfolio Pro `user_id`, containing the LINE user ID, enabled state, friendship state, and timestamps. Add a one-time OAuth state table that expires after ten minutes and is consumed atomically.

Notification delivery will use a separate per-channel record for an outbox row. This prevents a successful Messenger send from suppressing LINE, and prevents a LINE delivery failure from changing the original alert decision.

## Error handling

- Expired, missing, or replayed OAuth states are rejected.
- Invalid webhook signatures return 403 and do not change data.
- A user linked through LINE Login but not yet a friend sees a clear web status and add-friend action.
- A push failure marks only that LINE delivery as failed or retryable; it never removes the alert or changes another channel.
- Missing LINE environment variables make LINE endpoints report configuration unavailable, while Messenger continues working.

## UI

The profile modal gains a LINE row below Messenger. It shows connect, connected, waiting for friend, and disconnect states. Notification settings gain delivery-channel toggles. Existing Messenger settings stay available and unchanged.

## Tests and verification

- Unit tests cover state generation/consumption, signature validation, login callback verification, and LINE delivery error classification.
- Integration-level tests cover the link status API shape and an outbox row producing independent Messenger and LINE delivery attempts.
- Syntax checks cover new service and server changes.
- Production smoke checks confirm the callback and webhook endpoints exist, without sending a message or exposing credentials.

## Out of scope

- LINE chatbot commands, rich menus, broadcasts, and paid-message management.
- Changing the existing Messenger flow.
