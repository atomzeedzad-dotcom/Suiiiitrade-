const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');

test('LINE database schema stores a unique Portfolio Pro and LINE user link', () => {
    const sql = fs.readFileSync('supabase/line.sql', 'utf8');
    assert.match(sql, /create table if not exists public\.line_links/i);
    assert.match(sql, /user_id uuid primary key references auth\.users\(id\) on delete cascade/i);
    assert.match(sql, /line_user_id text not null unique/i);
});

test('LINE OAuth schema uses an expiring single-use state', () => {
    const sql = fs.readFileSync('supabase/line.sql', 'utf8');
    assert.match(sql, /create table if not exists public\.line_oauth_states/i);
    assert.match(sql, /expires_at timestamptz not null/i);
    assert.match(sql, /used_at timestamptz/i);
});

test('LINE authorization URL carries a state and callback URL', () => {
    const { buildAuthorizeUrl } = require('../services/line');
    const url = new URL(buildAuthorizeUrl('state-value', 'https://app.example/api/line/callback', '12345'));
    assert.equal(url.origin, 'https://access.line.me');
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.equal(url.searchParams.get('state'), 'state-value');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://app.example/api/line/callback');
    assert.equal(url.searchParams.get('client_id'), '12345');
});

test('LINE webhook signature validation rejects a modified payload', () => {
    const { verifyWebhookSignature } = require('../services/line');
    const body = Buffer.from('{"events":[]}');
    const secret = 'line-webhook-secret';
    const signature = crypto.createHmac('sha256', secret).update(body).digest('base64');
    assert.equal(verifyWebhookSignature(body, signature, secret), true);
    assert.equal(verifyWebhookSignature(Buffer.from('{}'), signature, secret), false);
});

test('LINE send errors classify user delivery errors as permanent', () => {
    const { classifySendError } = require('../services/line');
    assert.deepEqual(classifySendError({ response: { status: 400 } }), { kind: 'permanent', reason: 'http_400' });
    assert.deepEqual(classifySendError({ response: { status: 429 } }), { kind: 'rate', reason: 'http_429' });
});

test('server registers LINE status, login callback, and webhook routes', () => {
    const source = fs.readFileSync('server.js', 'utf8');
    assert.match(source, /app\.get\('\/api\/line\/link', authMiddleware/);
    assert.match(source, /app\.get\('\/api\/line\/authorize', authMiddleware/);
    assert.match(source, /app\.get\('\/api\/line\/callback'/);
    assert.match(source, /app\.post\('\/api\/line\/webhook'/);
});

test('notification delivery schema keeps LINE independent from outbox state', () => {
    const sql = fs.readFileSync('supabase/line.sql', 'utf8');
    assert.match(sql, /create table if not exists public\.notification_deliveries/i);
    assert.match(sql, /unique\(outbox_id, channel\)/i);
});

test('example environment documents all LINE secret names without values', () => {
    const env = fs.readFileSync('.env.example', 'utf8');
    for (const name of ['LINE_LOGIN_CHANNEL_ID', 'LINE_LOGIN_CHANNEL_SECRET', 'LINE_MESSAGING_CHANNEL_ACCESS_TOKEN', 'LINE_MESSAGING_CHANNEL_SECRET', 'LINE_ADD_FRIEND_URL']) {
        assert.match(env, new RegExp('^#?\\s*' + name + '=', 'm'));
    }
});

test('profile settings present a no-code LINE connection flow', () => {
    const page = fs.readFileSync('dashboard.html', 'utf8');
    assert.match(page, /id="pm-line-action"/);
    assert.match(page, /\/api\/line\/authorize/);
    assert.match(page, /window\.location\.assign\(authorizationUrl\)/);
    assert.match(page, /refreshLineStatus/);
});

test('LINE commands mirror Messenger news commands and preserve morning message parts', () => {
    const line = fs.readFileSync('services/line.js', 'utf8');
    const server = fs.readFileSync('server.js', 'utf8');
    assert.match(line, /parseTickerRequest/);
    assert.match(line, /\^\(MORNING\|ข่าวเช้า\)\$/);
    assert.match(line, /\^\(PORTFOLIO\|WATCHLIST\)\$/);
    assert.match(line, /sendParts\(lineUserId, parts/);
    assert.match(server, /onCollectionNews:\s*\(userId, kind\)\s*=>\s*notifications\.getCollectionNews\(userId, kind\)/);
});
