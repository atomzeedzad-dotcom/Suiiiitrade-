# LINE Notification Channel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a signed-in Portfolio Pro user authorize LINE Login, add the Official Account, and receive the existing notification outbox through LINE.

**Architecture:** A new `services/line.js` encapsulates OAuth state, LINE webhook validation, link persistence, and push delivery. `server.js` exposes authenticated link endpoints and a signed public webhook. Notification decisions remain in `services/notifications.js`; a delivery table fans an existing outbox row to each enabled channel so Messenger and LINE succeed or fail independently.

**Tech Stack:** Express 5, Node crypto, Axios, Supabase service role, LINE Login OAuth 2.1, LINE Messaging API, vanilla JavaScript, Node test runner.

---

### Task 1: Create the database migration

**Files:**
- Create: `supabase/line.sql`
- Test: `tests/line.test.js`

- [ ] **Step 1: Write failing table-contract tests**

```js
test('LINE link SQL has one link per Portfolio Pro user and one LINE user', () => {
  const sql = fs.readFileSync('supabase/line.sql', 'utf8');
  assert.match(sql, /create table if not exists public\.line_links/i);
  assert.match(sql, /user_id uuid primary key references auth\.users\(id\) on delete cascade/i);
  assert.match(sql, /line_user_id text not null unique/i);
});

test('LINE OAuth states are short-lived and single-use', () => {
  const sql = fs.readFileSync('supabase/line.sql', 'utf8');
  assert.match(sql, /create table if not exists public\.line_oauth_states/i);
  assert.match(sql, /expires_at timestamptz not null/i);
  assert.match(sql, /used_at timestamptz/i);
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `node --test tests/line.test.js`

Expected: FAIL because `supabase/line.sql` does not exist.

- [ ] **Step 3: Add the minimal SQL migration**

```sql
create table if not exists public.line_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  line_user_id text not null unique,
  enabled boolean not null default true,
  friend_status text not null default 'unknown' check (friend_status in ('unknown', 'following', 'unfollowed')),
  linked_at timestamptz not null default now(),
  followed_at timestamptz,
  unfollowed_at timestamptz
);

create table if not exists public.line_oauth_states (
  state_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists line_oauth_states_expiry_idx on public.line_oauth_states(expires_at);
alter table public.line_links enable row level security;
alter table public.line_oauth_states enable row level security;
```

- [ ] **Step 4: Run the test and verify it passes**

Run: `node --test tests/line.test.js`

Expected: PASS.

### Task 2: Build the isolated LINE service with tests

**Files:**
- Create: `services/line.js`
- Modify: `tests/line.test.js`

- [ ] **Step 1: Add failing service tests**

```js
const { hashState, buildAuthorizeUrl, verifyWebhookSignature, classifySendError } = require('../services/line');

test('buildAuthorizeUrl includes a URL-safe one-time state and configured callback', () => {
  const url = new URL(buildAuthorizeUrl('state-value', 'https://app.example/api/line/callback'));
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('state'), 'state-value');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://app.example/api/line/callback');
});

test('verifyWebhookSignature accepts LINE HMAC and rejects a changed body', () => {
  const body = Buffer.from('{"events":[]}');
  const key = 'secret';
  const signature = crypto.createHmac('sha256', key).update(body).digest('base64');
  assert.equal(verifyWebhookSignature(body, signature, key), true);
  assert.equal(verifyWebhookSignature(Buffer.from('{}'), signature, key), false);
});

test('classifySendError marks a non-friend response as permanent', () => {
  assert.deepEqual(classifySendError({ response: { status: 400 } }), { kind: 'permanent', reason: 'http_400' });
});
```

- [ ] **Step 2: Run the service tests and verify they fail**

Run: `node --test tests/line.test.js`

Expected: FAIL because `services/line.js` does not exist.

- [ ] **Step 3: Implement only the tested pure helpers and service boundary**

```js
const crypto = require('crypto');
const axios = require('axios');
const STATE_TTL_MS = 10 * 60 * 1000;

function hashState(value) { return crypto.createHash('sha256').update(String(value)).digest('hex'); }
function buildAuthorizeUrl(state, callback) {
  const url = new URL('https://access.line.me/oauth2/v2.1/authorize');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', process.env.LINE_LOGIN_CHANNEL_ID || '');
  url.searchParams.set('redirect_uri', callback);
  url.searchParams.set('state', state);
  url.searchParams.set('scope', 'profile openid');
  return url.toString();
}
function verifyWebhookSignature(rawBody, signature, secret) {
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
  const a = Buffer.from(String(signature || ''));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

Add database-backed functions for state creation/consumption, link status, unlink, authorization-code exchange, ID-token verification, webhook follow/unfollow handling, and `sendText(lineUserId, text)`. Each must throw a configuration error if required environment variables are absent and must never log tokens, codes, IDs, or message bodies.

- [ ] **Step 4: Run the service tests and verify they pass**

Run: `node --test tests/line.test.js`

Expected: PASS.

### Task 3: Expose secure LINE endpoints in Express

**Files:**
- Modify: `server.js`
- Modify: `tests/line.test.js`

- [ ] **Step 1: Add failing endpoint-contract tests**

```js
test('server declares authenticated LINE link and OAuth routes', () => {
  const source = fs.readFileSync('server.js', 'utf8');
  assert.match(source, /app\.get\('\/api\/line\/link', authMiddleware/);
  assert.match(source, /app\.get\('\/api\/line\/authorize', authMiddleware/);
  assert.match(source, /app\.get\('\/api\/line\/callback'/);
  assert.match(source, /app\.post\('\/api\/line\/webhook'/);
});
```

- [ ] **Step 2: Run the endpoint-contract test and verify it fails**

Run: `node --test tests/line.test.js`

Expected: FAIL because LINE routes are absent.

- [ ] **Step 3: Add routes with raw-body signature validation**

```js
app.get('/api/line/link', authMiddleware, async (req, res) => {
  const link = await line.getLink(req.user.id);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ connected: !!link, enabled: !!link?.enabled, friendStatus: link?.friend_status || 'unknown', addFriendUrl: process.env.LINE_ADD_FRIEND_URL || null });
});

app.get('/api/line/authorize', authMiddleware, async (req, res) => {
  const callback = new URL('/api/line/callback', publicBaseUrl(req)).toString();
  res.redirect(302, await line.createAuthorization(req.user.id, callback));
});

app.post('/api/line/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  if (!line.verifyWebhookSignature(req.body, req.get('x-line-signature'), process.env.LINE_MESSAGING_CHANNEL_SECRET)) return res.sendStatus(403);
  await line.handleWebhook(JSON.parse(req.body.toString('utf8')));
  res.sendStatus(200);
});
```

Ensure the LINE webhook route is registered before `express.json()` or preserve its raw body in the JSON `verify` hook. Callback failures must render a Thai HTML message that tells the user to return to Portfolio Pro and retry, without echoing provider error details.

- [ ] **Step 4: Run the endpoint-contract test and syntax check**

Run: `node --test tests/line.test.js; node --check server.js`

Expected: PASS and no syntax errors.

### Task 4: Fan out notifications to LINE without changing alert decisions

**Files:**
- Modify: `supabase/line.sql`
- Modify: `services/notifications.js`
- Modify: `tests/line.test.js`

- [ ] **Step 1: Add failing independent-delivery tests**

```js
test('LINE delivery records do not reuse the Messenger outbox status', () => {
  const sql = fs.readFileSync('supabase/line.sql', 'utf8');
  assert.match(sql, /create table if not exists public\.notification_deliveries/i);
  assert.match(sql, /unique\(outbox_id, channel\)/i);
});

test('notification service receives a LINE sender dependency', () => {
  const source = fs.readFileSync('services/notifications.js', 'utf8');
  assert.match(source, /sendLineText/);
  assert.match(source, /line_links/);
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `node --test tests/line.test.js`

Expected: FAIL because independent delivery does not exist.

- [ ] **Step 3: Add per-channel delivery storage and sender logic**

```sql
create table if not exists public.notification_deliveries (
  id bigint generated always as identity primary key,
  outbox_id bigint not null references public.notification_outbox(id) on delete cascade,
  channel text not null check (channel in ('messenger', 'line')),
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'suppressed')),
  reason text,
  attempts smallint not null default 0,
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  unique(outbox_id, channel)
);
```

Update notification configuration to accept `sendLineText: line.sendText`. For each eligible outbox row, create a `line` delivery only for links that are enabled and have `friend_status = 'following'`. Claim and update the delivery record atomically; call the LINE sender; keep the original outbox status as the alert lifecycle record. Existing Messenger delivery behavior must remain unchanged.

- [ ] **Step 4: Run tests and verify they pass**

Run: `node --test tests/line.test.js tests/priceRuleTransition.test.js tests/watchlistAccount.test.js`

Expected: PASS.

### Task 5: Add the web connection UI

**Files:**
- Create backup: `design/dashboard.html.before-line-channel-2026-09-26`
- Modify: `dashboard.html`
- Modify: `tests/line.test.js`

- [ ] **Step 1: Add a failing HTML contract test**

```js
test('profile settings exposes a LINE connection control', () => {
  const html = fs.readFileSync('dashboard.html', 'utf8');
  assert.match(html, /id="pm-line-action"/);
  assert.match(html, /\/api\/line\/authorize/);
  assert.match(html, /เชื่อม LINE/);
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `node --test tests/line.test.js`

Expected: FAIL because the LINE control is absent.

- [ ] **Step 3: Implement the minimal profile row**

Add a LINE row beneath Messenger that:

```html
<b>LINE</b>
<small id="pm-line-status">กำลังตรวจสอบสถานะ...</small>
<button type="button" class="pm-btn pm-btn-secondary" id="pm-line-action">เชื่อม LINE</button>
```

Fetch `/api/line/link` while the profile modal is open. The button navigates to `/api/line/authorize`. After callback return, reload the link status. For `friendStatus !== 'following'`, show an add-friend link from `addFriendUrl` and the Thai instruction to add Portfolio Pro Official Account before receiving notifications. Do not duplicate or change Messenger controls.

- [ ] **Step 4: Run UI test and JavaScript parse check**

Run: `node --test tests/line.test.js; node -e "const fs=require('fs'),vm=require('vm'); const s=fs.readFileSync('dashboard.html','utf8'); [...s.matchAll(/<script(?:[^>]*)>([\s\S]*?)<\\/script>/g)].forEach((m,i)=>new vm.Script(m[1],{filename:'dashboard-inline-'+i+'.js'})); console.log('inline scripts parse')"`

Expected: PASS and `inline scripts parse`.

### Task 6: Configure, verify, and hand off safely

**Files:**
- Modify: `.env.example`
- Test: `tests/line.test.js`

- [ ] **Step 1: Add an environment-name contract test**

```js
test('example environment documents LINE credentials without values', () => {
  const env = fs.readFileSync('.env.example', 'utf8');
  for (const name of ['LINE_LOGIN_CHANNEL_ID', 'LINE_LOGIN_CHANNEL_SECRET', 'LINE_MESSAGING_CHANNEL_ACCESS_TOKEN', 'LINE_MESSAGING_CHANNEL_SECRET', 'LINE_ADD_FRIEND_URL']) assert.match(env, new RegExp('^' + name + '=', 'm'));
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `node --test tests/line.test.js`

Expected: FAIL because LINE variables are not documented.

- [ ] **Step 3: Add empty environment variable names only**

```dotenv
LINE_LOGIN_CHANNEL_ID=
LINE_LOGIN_CHANNEL_SECRET=
LINE_MESSAGING_CHANNEL_ACCESS_TOKEN=
LINE_MESSAGING_CHANNEL_SECRET=
LINE_ADD_FRIEND_URL=
```

- [ ] **Step 4: Run the complete verification suite**

Run: `node --test tests/*.test.js; node --check services/line.js; node --check services/notifications.js; node --check server.js; node scripts/collab.js check codex`

Expected: all tests pass and the collaboration check reports `CHECK ok`.

- [ ] **Step 5: Perform independent review before a future production deploy**

Review database migration, OAuth state handling, webhook signature validation, and secrets handling. Do not deploy until the user explicitly asks and LINE credentials are set in Vercel.
