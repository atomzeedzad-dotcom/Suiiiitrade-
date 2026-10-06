const crypto = require('crypto');
const axios = require('axios');
const { createClient } = require('@supabase/supabase-js');
const { parseTickerRequest, sendTickerNewsOnDemand } = require('./tickerNewsCommand');

const CODE_LIFETIME_MS = 10 * 60 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const GRAPH_VERSION = 'v25.0';

function database() {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) throw new Error('Messenger storage is not configured');
    return createClient(process.env.SUPABASE_URL || 'https://wnexqzztsrjyozvnxypz.supabase.co', key,
        { auth: { persistSession: false, autoRefreshToken: false } });
}

function hashCode(code) {
    return crypto.createHash('sha256').update(code).digest('hex');
}

function newCode() {
    const bytes = crypto.randomBytes(12);
    return Array.from(bytes, (value) => CODE_ALPHABET[value & 31]).join('');
}

async function createPairingCode(userId) {
    const db = database();
    const code = newCode();
    const expiresAt = new Date(Date.now() + CODE_LIFETIME_MS).toISOString();
    const { error: removeError } = await db.from('messenger_pairing_codes').delete().eq('user_id', userId);
    if (removeError) throw removeError;
    const { error } = await db.from('messenger_pairing_codes').insert({
        code_hash: hashCode(code), user_id: userId, expires_at: expiresAt
    });
    if (error) throw error;
    return { code, expiresAt };
}

async function getLink(userId) {
    const { data, error } = await database().from('messenger_links')
        .select('enabled, linked_at, last_inbound_at').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    return data;
}

async function unlink(userId) {
    const db = database();
    const { error } = await db.from('messenger_links').delete().eq('user_id', userId);
    if (error) throw error;
    const { error: codeError } = await db.from('messenger_pairing_codes').delete().eq('user_id', userId);
    if (codeError) throw codeError;
}

// Meta allows free-form messages only inside the 24-hour window after the person's last message
// (messaging_type RESPONSE). Stock/news alerts are not an allowed Utility template use case and the
// old message tags are retired, so the notifier only sends while that window is open.
const WINDOW_MS = 24 * 60 * 60 * 1000;
const WINDOW_MARGIN_MS = 10 * 60 * 1000;

function windowOpen(lastInboundAt, now = Date.now()) {
    const t = Date.parse(lastInboundAt || '');
    return Number.isFinite(t) && now < t + WINDOW_MS - WINDOW_MARGIN_MS;
}

function windowEndsAt(lastInboundAt) {
    const t = Date.parse(lastInboundAt || '');
    return Number.isFinite(t) ? new Date(t + WINDOW_MS).toISOString() : null;
}

// kind: 'window' (outside the 24h window), 'permanent' (token, permission, person unavailable),
// 'rate' / 'transient' (retry later). Only Meta's code numbers are kept, never the token or PSID.
function classifySendError(error) {
    const e = (error && error.response && error.response.data && error.response.data.error) || {};
    const code = Number(e.code), sub = Number(e.error_subcode);
    let kind = 'transient';
    if (code === 10 && sub === 2018278) kind = 'window';
    else if (code === 190 || code === 200 || code === 230 || code === 551 || code === 100 || code === 10) kind = 'permanent';
    else if (code === 4 || code === 32 || code === 613 || code === 368) kind = 'rate';
    const status = error && error.response ? error.response.status : null;
    const reason = e.code ? `meta_${code}${sub ? '_' + sub : ''}` : (status ? 'http_' + status : (error && error.code) || 'network');
    return { kind, reason: String(reason).slice(0, 60) };
}

async function sendText(psid, text) {
    const token = process.env.META_PAGE_ACCESS_TOKEN;
    if (!token) { const e = new Error('Messenger Page token is not configured'); e.notifyKind = 'permanent'; e.notifyReason = 'page_token_missing'; throw e; }
    try {
        await axios.post(`https://graph.facebook.com/${GRAPH_VERSION}/me/messages`, {
            recipient: { id: psid }, messaging_type: 'RESPONSE', message: { text: String(text).slice(0, 2000) }
        }, { headers: { Authorization: `Bearer ${token}` }, timeout: 8000 });
    } catch (error) {
        const c = classifySendError(error);
        const e = new Error('Messenger send failed');
        e.notifyKind = c.kind; e.notifyReason = c.reason;
        throw e;
    }
}

async function sendReply(psid, text) {
    const token = process.env.META_PAGE_ACCESS_TOKEN;
    if (!token) throw new Error('Messenger Page token is not configured');
    await axios.post(`https://graph.facebook.com/${GRAPH_VERSION}/me/messages`, {
        recipient: { id: psid }, messaging_type: 'RESPONSE', message: { text }
    }, { headers: { Authorization: `Bearer ${token}` }, timeout: 8000 });
}

async function sendTrackedReply({ db, linked, psid, pageId, messageId, key, title, command, fetchReply }) {
    const dedupeKey = key + ':' + hashCode(`${pageId}:${psid}:${messageId}`);
    return sendTickerNewsOnDemand(command, {
        claim: async () => {
            const { data, error } = await db.from('notification_outbox').upsert({
                user_id: linked.user_id, category: 'system', dedupe_key: dedupeKey,
                title, body: title, status: 'sending'
            }, { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true }).select('id');
            if (error) {
                console.error('[messenger] Could not record request:', error.code || 'database error');
                const retryError = new Error('Could not record Messenger request');
                retryError.retryableTicker = true;
                throw retryError;
            }
            if (data && data.length) return data[0].id;
            const { data: retry, error: retryError } = await db.from('notification_outbox')
                .update({ status: 'sending', reason: null, updated_at: new Date().toISOString() })
                .eq('user_id', linked.user_id).eq('dedupe_key', dedupeKey)
                .eq('status', 'failed').eq('reason', 'manual_send_transient').select('id');
            if (retryError) {
                const e = new Error('Could not retry Messenger request');
                e.retryableTicker = true;
                throw e;
            }
            return retry && retry.length ? retry[0].id : null;
        },
        fetchReply,
        send: async (reply) => {
            try { await sendReply(psid, reply); }
            catch (error) {
                const status = error.response && error.response.status;
                error.retryableTicker = !status || status === 429 || status >= 500;
                throw error;
            }
        },
        finalize: async (id, status, body, sendError) => {
            const patch = { status, body, updated_at: new Date().toISOString() };
            if (status === 'sent') patch.sent_at = new Date().toISOString();
            else patch.reason = sendError && sendError.retryableTicker ? 'manual_send_transient' : 'manual_send_failed';
            const { error } = await db.from('notification_outbox').update(patch)
                .eq('id', id).eq('user_id', linked.user_id);
            if (error) console.error('[messenger] Could not update request:', error.code || 'database error');
        },
        onFetchError: (error) => console.error('[messenger] News request failed:', error.code || error.name || 'source error')
    });
}

async function handleMessage(event, pageId) {
    if (!event || !event.sender || !event.sender.id || !event.message || event.message.is_echo) return;
    const psid = String(event.sender.id);
    const text = String(event.message.text || '').trim();
    if (!text) return;
    const db = database();
    const normalized = text.toUpperCase();
    const now = new Date().toISOString();
    const { data: linked } = await db.from('messenger_links').select('user_id, enabled').eq('psid', psid).maybeSingle();
    if (linked) {
        const { error: touchError } = await db.from('messenger_links').update({ last_inbound_at: now }).eq('psid', psid);
        if (touchError) console.error('[messenger] Could not record inbound time:', touchError.code || 'database error');
    }
    if (linked && /^(เริ่ม|START|ต่อ|เปิด)$/i.test(text)) {
        const { error } = await db.from('messenger_links').update({ enabled: true }).eq('psid', psid);
        if (error) throw error;
        await sendReply(psid, 'เปิดรับแจ้งเตือนแล้ว จะส่งให้ภายใน 24 ชั่วโมงนับจากข้อความนี้ ตามที่ตั้งค่าไว้ในเว็บ Portfolio Pro พิมพ์ "หยุด" เพื่อปิด');
        if (hooks.onInbound) await hooks.onInbound(linked.user_id).catch(() => {});
        return;
    }
    if (/^(หยุด|STOP)$/i.test(text)) {
        const { error } = await db.from('messenger_links').update({ enabled: false, last_inbound_at: now }).eq('psid', psid);
        if (error) throw error;
        await sendReply(psid, 'หยุดการแจ้งเตือนแล้ว คุณเปิดใหม่ได้ในหน้าโปรไฟล์ Portfolio Pro');
        return;
    }

    if (/^(MORNING|ข่าวเช้า)$/i.test(text)) {
        if (!linked) {
            await sendReply(psid, 'กรุณาเชื่อม Messenger กับบัญชี Portfolio Pro ก่อน แล้วพิมพ์ MORNING อีกครั้ง');
            return;
        }
        if (!linked.enabled) {
            await sendReply(psid, 'การแจ้งเตือนปิดอยู่ พิมพ์ "เริ่ม" เพื่อเปิด แล้วพิมพ์ MORNING อีกครั้ง');
            return;
        }
        if (!hooks.onMorningBrief) {
            await sendReply(psid, 'ระบบสรุปข่าวเช้ายังไม่พร้อม กรุณาลองใหม่ภายหลัง');
            return;
        }
        let parts;
        try { parts = await hooks.onMorningBrief(linked.user_id); }
        catch (error) {
            console.error('[messenger] Morning brief failed:', error.code || error.name || 'source error');
            parts = ['ขออภัย ดึงสรุปข่าวเช้าไม่สำเร็จในขณะนี้ กรุณาลองใหม่อีกครั้ง'];
        }
        const messageId = String(event.message.mid || `${event.timestamp || Date.now()}:${text}`);
        for (let i = 0; i < parts.length; i++) {
            await sendTrackedReply({
                db, linked, psid, pageId, messageId, key: `morning-request:${i + 1}`,
                title: `สรุปข่าวเช้า ${i + 1}`, command: 'MORNING', fetchReply: async () => parts[i]
            });
        }
        return;
    }

    const collection = /^(PORTFOLIO|WATCHLIST)$/i.exec(text);
    if (collection) {
        if (!linked) { await sendReply(psid, 'กรุณาเชื่อม Messenger กับบัญชี Portfolio Pro ก่อน'); return; }
        if (!linked.enabled) { await sendReply(psid, 'การแจ้งเตือนปิดอยู่ พิมพ์ "เริ่ม" เพื่อเปิด'); return; }
        if (!hooks.onCollectionNews) { await sendReply(psid, 'ระบบข่าวยังไม่พร้อม กรุณาลองใหม่ภายหลัง'); return; }
        const kind = collection[1].toLowerCase();
        const messageId = String(event.message.mid || `${event.timestamp || Date.now()}:${text}`);
        await sendTrackedReply({
            db, linked, psid, pageId, messageId, key: `${kind}-request`,
            title: `ข่าว ${kind}`, command: kind,
            fetchReply: () => hooks.onCollectionNews(linked.user_id, kind)
        });
        return;
    }

    const ticker = parseTickerRequest(text);
    if (ticker) {
        if (!linked) {
            await sendReply(psid, 'กรุณาเชื่อม Messenger กับบัญชี Portfolio Pro ก่อน แล้วพิมพ์ชื่อหุ้น เช่น AAPL หรือ PTT.BK เพื่อดูข่าวล่าสุด');
            return;
        }
        if (!linked.enabled) {
            await sendReply(psid, 'การแจ้งเตือนปิดอยู่ พิมพ์ "เริ่ม" เพื่อเปิด แล้วส่งชื่อหุ้นอีกครั้ง');
            return;
        }
        if (!hooks.onTickerNews) {
            await sendReply(psid, 'ระบบค้นข่าวยังไม่พร้อม กรุณาลองใหม่ภายหลัง');
            return;
        }
        const messageId = String(event.message.mid || `${event.timestamp || Date.now()}:${text}`);
        await sendTrackedReply({
            db, linked, psid, pageId, messageId, key: 'ticker-request', title: `ข่าว ${ticker}`,
            command: ticker, fetchReply: hooks.onTickerNews
        });
        return;
    }

    const match = /^(?:เชื่อม|LINK)\s+([A-Z2-9]{12})$/.exec(normalized);
    if (!match) {
        if (!linked) return;
        if (linked.enabled) {
            await sendReply(psid, 'รับข้อความแล้ว เปิดรับแจ้งเตือนต่ออีก 24 ชั่วโมง พิมพ์ MORNING, PORTFOLIO, WATCHLIST หรือชื่อหุ้น เช่น AAPL เพื่อดูข่าว พิมพ์ "หยุด" เพื่อปิด');
            if (hooks.onInbound) await hooks.onInbound(linked.user_id).catch(() => {});
        } else {
            await sendReply(psid, 'การแจ้งเตือนปิดอยู่ พิมพ์ "เริ่ม" เพื่อเปิดใหม่');
        }
        return;
    }
    const { data: codes, error: lookupError } = await db.from('messenger_pairing_codes')
        .select('user_id').eq('code_hash', hashCode(match[1])).is('used_at', null).gt('expires_at', now).limit(1);
    if (lookupError) throw lookupError;
    if (!codes || !codes.length) {
        await sendReply(psid, 'รหัสเชื่อมต่อไม่ถูกต้องหรือหมดอายุ กรุณาสร้างรหัสใหม่ใน Portfolio Pro');
        return;
    }
    // Conditional update consumes the code exactly once, including under concurrent webhook deliveries.
    const { data: consumed, error: consumeError } = await db.from('messenger_pairing_codes')
        .update({ used_at: now }).eq('code_hash', hashCode(match[1]))
        .is('used_at', null).gt('expires_at', now).select('user_id');
    if (consumeError) throw consumeError;
    if (!consumed || consumed.length !== 1) return;
    const userId = consumed[0].user_id;
    const { error: linkError } = await db.from('messenger_links').upsert({
        user_id: userId, psid, page_id: String(pageId || ''), enabled: true,
        last_inbound_at: now, linked_at: now
    }, { onConflict: 'user_id' });
    if (linkError) {
        console.error('[messenger] Could not link account:', linkError.code || 'database error');
        await sendReply(psid, 'เชื่อมบัญชีไม่สำเร็จ กรุณาสร้างรหัสใหม่แล้วลองอีกครั้ง');
        return;
    }
    await sendReply(psid, 'เชื่อม Messenger กับ Portfolio Pro สำเร็จแล้ว ตั้งค่าที่เว็บ (โปรไฟล์ > ตั้งค่าการแจ้งเตือน) พิมพ์ MORNING, PORTFOLIO, WATCHLIST หรือชื่อหุ้น เช่น AAPL เพื่อดูข่าว Messenger ส่งได้ภายใน 24 ชม. หลังคุณทักเพจ พิมพ์ "หยุด" เพื่อปิด');
}

async function handleWebhook(body) {
    if (!body || body.object !== 'page' || !Array.isArray(body.entry)) return;
    let retryableError = null;
    for (const entry of body.entry) {
        for (const event of (entry.messaging || [])) {
            try { await handleMessage(event, entry.id); }
            catch (error) {
                console.error('[messenger] Event handling failed:', error.code || error.message);
                if (error.retryableTicker) retryableError = error;
            }
        }
    }
    if (retryableError) throw retryableError;
}

const hooks = { onInbound: null, onTickerNews: null, onMorningBrief: null, onCollectionNews: null };
function setInboundHandler(fn) { hooks.onInbound = fn; }
function setTickerNewsHandler(fn) { hooks.onTickerNews = fn; }
function setMorningBriefHandler(fn) { hooks.onMorningBrief = fn; }
function setCollectionNewsHandler(fn) { hooks.onCollectionNews = fn; }

module.exports = {
    createPairingCode, getLink, unlink, handleWebhook,
    sendText, windowOpen, windowEndsAt, setInboundHandler, setTickerNewsHandler, setMorningBriefHandler, setCollectionNewsHandler, database
};
