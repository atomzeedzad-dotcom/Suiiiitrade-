const axios = require('axios');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const { parseTickerRequest } = require('./tickerNewsCommand');

const STATE_LIFETIME_MS = 10 * 60 * 1000;
let client;
const hooks = {};

function database() {
    if (client) return client;
    // Keep the LINE service aligned with server.js. SUPABASE_URL is optional in
    // this project because the public project URL is already configured there.
    const url = process.env.SUPABASE_URL || 'https://wnexqzztsrjyozvnxypz.supabase.co';
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
        const error = new Error('LINE notifications require Supabase server credentials');
        error.code = 'line_not_configured';
        throw error;
    }
    client = createClient(url, key, { auth: { persistSession: false } });
    return client;
}

function required(name) {
    const value = String(process.env[name] || '').trim();
    if (value) return value;
    const error = new Error(`${name} is not configured`);
    error.code = 'line_not_configured';
    throw error;
}

function hashState(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
}

function buildAuthorizeUrl(state, callbackUrl, channelId = process.env.LINE_LOGIN_CHANNEL_ID) {
    const url = new URL('https://access.line.me/oauth2/v2.1/authorize');
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', channelId || '');
    url.searchParams.set('redirect_uri', callbackUrl);
    url.searchParams.set('state', state);
    url.searchParams.set('scope', 'openid profile');
    url.searchParams.set('prompt', 'consent');
    return url.toString();
}

function verifyWebhookSignature(rawBody, signature, secret = process.env.LINE_MESSAGING_CHANNEL_SECRET) {
    if (!rawBody || !signature || !secret) return false;
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
    const actual = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    return actual.length === expectedBuffer.length && crypto.timingSafeEqual(actual, expectedBuffer);
}

function classifySendError(error) {
    const status = Number(error && error.response && error.response.status);
    if (status === 429) return { kind: 'rate', reason: 'http_429' };
    if (status >= 400 && status < 500) return { kind: 'permanent', reason: `http_${status}` };
    return { kind: 'transient', reason: status ? `http_${status}` : 'network_error' };
}

function asText(value, fallback) {
    if (typeof value === 'string') return value;
    return fallback;
}

async function sendParts(lineUserId, parts, fallback) {
    const messages = Array.isArray(parts) ? parts : [asText(parts, fallback)];
    for (const message of messages) {
        const text = String(message || '').trim();
        if (text) await sendText(lineUserId, text.slice(0, 5000));
    }
}

async function getLink(userId) {
    const { data, error } = await database().from('line_links')
        .select('enabled, friend_status, linked_at, updated_at').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    return data;
}

async function unlink(userId) {
    const { error } = await database().from('line_links').delete().eq('user_id', userId);
    if (error) throw error;
}

function setMessageHandlers(next) {
    Object.assign(hooks, next || {});
}

async function createAuthorization(userId, callbackUrl) {
    const state = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + STATE_LIFETIME_MS).toISOString();
    const { error } = await database().from('line_oauth_states').insert({
        state_hash: hashState(state), user_id: userId, expires_at: expiresAt
    });
    if (error) throw error;
    return { authorizationUrl: buildAuthorizeUrl(state, callbackUrl, required('LINE_LOGIN_CHANNEL_ID')) };
}

async function completeAuthorization({ state, code, callbackUrl }) {
    if (!state || !code) {
        const error = new Error('LINE login response is incomplete');
        error.code = 'line_oauth_invalid';
        throw error;
    }
    const now = new Date().toISOString();
    const stateHash = hashState(state);
    const { data: consumed, error: consumeError } = await database().from('line_oauth_states')
        .update({ used_at: now }).eq('state_hash', stateHash).is('used_at', null).gt('expires_at', now)
        .select('user_id');
    if (consumeError) throw consumeError;
    if (!consumed || consumed.length !== 1) {
        const error = new Error('LINE login session expired or was already used');
        error.code = 'line_oauth_invalid';
        throw error;
    }

    const channelId = required('LINE_LOGIN_CHANNEL_ID');
    const token = await axios.post('https://api.line.me/oauth2/v2.1/token', new URLSearchParams({
        grant_type: 'authorization_code', code, redirect_uri: callbackUrl,
        client_id: channelId, client_secret: required('LINE_LOGIN_CHANNEL_SECRET')
    }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 });
    const idToken = token.data && token.data.id_token;
    const verified = await axios.post('https://api.line.me/oauth2/v2.1/verify', new URLSearchParams({
        id_token: idToken, client_id: channelId
    }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 });
    const lineUserId = String(verified.data && verified.data.sub || '');
    if (!lineUserId) throw new Error('LINE did not return a user identity');

    const userId = consumed[0].user_id;
    const { data: owner, error: ownerError } = await database().from('line_links')
        .select('user_id').eq('line_user_id', lineUserId).maybeSingle();
    if (ownerError) throw ownerError;
    if (owner && owner.user_id !== userId) {
        const error = new Error('This LINE account is already connected to another Portfolio Pro account');
        error.code = 'line_already_linked';
        throw error;
    }
    const { error: linkError } = await database().from('line_links').upsert({
        user_id: userId, line_user_id: lineUserId, enabled: true, linked_at: now, updated_at: now
    }, { onConflict: 'user_id' });
    if (linkError) throw linkError;
    return { userId, lineUserId };
}

async function handleWebhook(payload) {
    for (const event of (payload && payload.events) || []) {
        if (!event || !event.source || event.source.type !== 'user' || !event.source.userId) continue;
        const lineUserId = event.source.userId;
        if (event.type === 'message' && event.message && event.message.type === 'text') {
            const { data: linked, error: lookupError } = await database().from('line_links')
                .select('user_id, enabled').eq('line_user_id', lineUserId).maybeSingle();
            if (lookupError) throw lookupError;
            if (!linked) continue;
            await database().from('line_links').update({ friend_status: 'following', updated_at: new Date().toISOString() }).eq('line_user_id', lineUserId);
            const text = String(event.message.text || '').trim();
            if (/^(เริ่ม|start)$/i.test(text)) {
                await database().from('line_links').update({ enabled: true, updated_at: new Date().toISOString() }).eq('line_user_id', lineUserId);
                await sendText(lineUserId, 'เปิดรับแจ้งเตือน LINE แล้ว ระบบจะส่งข่าวและราคาเป้าหมายตามการตั้งค่าในเว็บ พิมพ์ MORNING, PORTFOLIO, WATCHLIST หรือชื่อหุ้น เช่น AAPL เพื่อดูข่าว พิมพ์ “หยุด” เพื่อปิด');
                if (hooks.onInbound) await hooks.onInbound(linked.user_id).catch(() => {});
            } else if (/^(หยุด|stop)$/i.test(text)) {
                await database().from('line_links').update({ enabled: false, updated_at: new Date().toISOString() }).eq('line_user_id', lineUserId);
                await sendText(lineUserId, 'หยุดรับแจ้งเตือน LINE แล้ว คุณเปิดใหม่ได้ด้วยคำว่า เริ่ม');
            } else if (!linked.enabled) {
                await sendText(lineUserId, 'การแจ้งเตือนปิดอยู่ พิมพ์ “เริ่ม” เพื่อเปิดใหม่');
            } else if (/^(MORNING|ข่าวเช้า)$/i.test(text)) {
                if (!hooks.onMorningBrief) {
                    await sendText(lineUserId, 'ระบบสรุปข่าวเช้ายังไม่พร้อม กรุณาลองใหม่ภายหลัง');
                } else {
                    try {
                        const parts = await hooks.onMorningBrief(linked.user_id);
                        await sendParts(lineUserId, parts, 'ยังไม่มีสรุปข่าวเช้าในขณะนี้');
                    } catch (error) {
                        console.error('[line] Morning brief failed:', error.code || error.name || 'source error');
                        await sendText(lineUserId, 'ขออภัย ดึงสรุปข่าวเช้าไม่สำเร็จในขณะนี้ กรุณาลองใหม่อีกครั้ง');
                    }
                }
            } else {
                const collection = /^(PORTFOLIO|WATCHLIST)$/i.exec(text);
                const ticker = parseTickerRequest(text);
                if (collection) {
                    if (!hooks.onCollectionNews) {
                        await sendText(lineUserId, 'ระบบข่าวยังไม่พร้อม กรุณาลองใหม่ภายหลัง');
                    } else {
                        try {
                            const parts = await hooks.onCollectionNews(linked.user_id, collection[1].toLowerCase());
                            await sendParts(lineUserId, parts, 'ยังไม่มีข่าวใหม่ในขณะนี้');
                        } catch (error) {
                            console.error('[line] Collection news failed:', error.code || error.name || 'source error');
                            await sendText(lineUserId, 'ขออภัย ดึงข่าวไม่สำเร็จในขณะนี้ กรุณาลองใหม่อีกครั้ง');
                        }
                    }
                } else if (ticker) {
                    if (!hooks.onTickerNews) {
                        await sendText(lineUserId, 'ระบบค้นข่าวยังไม่พร้อม กรุณาลองใหม่ภายหลัง');
                    } else {
                        try {
                            const parts = await hooks.onTickerNews(ticker);
                            await sendParts(lineUserId, parts, 'ไม่พบข่าวของหุ้นนี้ในขณะนี้');
                        } catch (error) {
                            console.error('[line] Ticker news failed:', error.code || error.name || 'source error');
                            await sendText(lineUserId, 'ขออภัย ดึงข่าวหุ้นไม่สำเร็จในขณะนี้ กรุณาลองใหม่อีกครั้ง');
                        }
                    }
                } else {
                    await sendText(lineUserId, 'พิมพ์ MORNING หรือ ข่าวเช้า เพื่อรับสรุปข่าว, PORTFOLIO หรือ WATCHLIST เพื่อดูข่าวหุ้นที่บันทึกไว้, หรือพิมพ์ชื่อหุ้น เช่น AAPL / ข่าว AMZN');
                }
            }
            continue;
        }
        if (event.type !== 'follow' && event.type !== 'unfollow') continue;
        const status = event.type === 'follow' ? 'following' : 'unfollowed';
        const { data: updated, error } = await database().from('line_links')
            .update({ friend_status: status, updated_at: new Date().toISOString() })
            .eq('line_user_id', event.source.userId).select('user_id');
        if (error) throw error;
        if (event.type === 'follow' && updated && updated.length) {
            try {
                await sendText(event.source.userId, 'เชื่อม LINE กับ Portfolio Pro แล้ว คุณจะได้รับข่าวหุ้น ข่าวเศรษฐกิจ และแจ้งเตือนราคาตามที่ตั้งไว้ในเว็บ');
            } catch (sendError) {
                console.error('[line] Welcome message failed:', classifySendError(sendError).reason);
            }
        }
    }
}

async function sendText(lineUserId, text) {
    const token = required('LINE_MESSAGING_CHANNEL_ACCESS_TOKEN');
    return axios.post('https://api.line.me/v2/bot/message/push', {
        to: lineUserId,
        messages: [{ type: 'text', text: String(text || '').slice(0, 5000) }]
    }, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, timeout: 10000 });
}

function isConfigured() {
    return Boolean(process.env.LINE_LOGIN_CHANNEL_ID && process.env.LINE_LOGIN_CHANNEL_SECRET &&
        process.env.LINE_MESSAGING_CHANNEL_ACCESS_TOKEN && process.env.LINE_MESSAGING_CHANNEL_SECRET);
}

module.exports = {
    database, getLink, unlink, createAuthorization, completeAuthorization, handleWebhook, setMessageHandlers, sendText, sendParts,
    buildAuthorizeUrl, verifyWebhookSignature, classifySendError, isConfigured
};
