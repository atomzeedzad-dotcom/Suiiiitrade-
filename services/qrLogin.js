// QR device login.
// A signed-in device asks for a short-lived code (AES-256-GCM sealed: user id, email, expiry, nonce).
// The new device redeems it; the server then asks Supabase (service role) for a one-time magic-link
// token hash, which the new device exchanges for its own session with auth.verifyOtp. No existing
// access/refresh token ever leaves the first device.
const crypto = require('crypto');

const QR_TTL_MS = 90 * 1000;
const usedNonces = new Map(); // nonce -> expiry; best-effort replay guard per warm instance

function sealKey(secret) {
    return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret), Buffer.from('portfolio-qr-login'), Buffer.from('v1'), 32));
}

function createCode(secret, { userId, email }) {
    const payload = { u: userId, e: email, x: Date.now() + QR_TTL_MS, n: crypto.randomBytes(12).toString('base64url') };
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', sealKey(secret), iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
    return { code: Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url'), expiresAt: payload.x };
}

// Returns { userId, email } or throws an error with .status.
function openCode(secret, code) {
    const fail = (status, message) => Object.assign(new Error(message), { status });
    if (typeof code !== 'string' || code.length < 40 || code.length > 600 || !/^[A-Za-z0-9_-]+$/.test(code)) throw fail(400, 'Invalid QR code');
    let payload;
    try {
        const raw = Buffer.from(code, 'base64url');
        const decipher = crypto.createDecipheriv('aes-256-gcm', sealKey(secret), raw.subarray(0, 12));
        decipher.setAuthTag(raw.subarray(12, 28));
        payload = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
    } catch (e) {
        throw fail(400, 'Invalid QR code');
    }
    const now = Date.now();
    if (!payload || typeof payload.x !== 'number' || payload.x < now) throw fail(410, 'QR code expired');
    for (const [n, exp] of usedNonces) if (exp < now) usedNonces.delete(n);
    if (usedNonces.has(payload.n)) throw fail(410, 'QR code already used');
    usedNonces.set(payload.n, payload.x);
    return { userId: payload.u, email: payload.e };
}

module.exports = { createCode, openCode, QR_TTL_MS };
