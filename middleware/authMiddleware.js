const crypto = require('crypto');
const axios = require('axios');
const jwt = require('jsonwebtoken');
const { getJwtSecret, JWT_ALGORITHMS } = require('../config/security');

// Supabase signs access tokens with an asymmetric key (ES256) published as JWKS. Tokens minted by
// this server's own /api/auth routes are HS256 with JWT_SECRET.
const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://wnexqzztsrjyozvnxypz.supabase.co').replace(/\/$/, '');
const SUPABASE_ISSUER = `${SUPABASE_URL}/auth/v1`;
const JWKS_REFETCH_MS = 60 * 1000;
let jwks = { fetchedAt: 0, keys: new Map() };

async function supabaseKey(kid) {
    if (!jwks.keys.has(kid) && Date.now() - jwks.fetchedAt > JWKS_REFETCH_MS) {
        jwks.fetchedAt = Date.now();
        try {
            const r = await axios.get(`${SUPABASE_ISSUER}/.well-known/jwks.json`, { timeout: 5000 });
            const keys = new Map();
            for (const jwk of (r.data && r.data.keys) || []) {
                if (jwk.kid) keys.set(jwk.kid, { alg: jwk.alg, key: crypto.createPublicKey({ key: jwk, format: 'jwk' }) });
            }
            jwks = { fetchedAt: Date.now(), keys };
        } catch (error) {
            console.error('[auth] JWKS fetch failed:', error.message);
        }
    }
    return jwks.keys.get(kid) || null;
}

// Returns the verified user from "Authorization: Bearer <jwt>", or null. Throws only when an
// HS256 token arrives and the server has no JWT secret configured.
async function userFromRequest(req) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    const decoded = jwt.decode(token, { complete: true });
    if (!decoded || !decoded.header) return null;

    let user;
    const { alg, kid } = decoded.header;
    if (JWT_ALGORITHMS.includes(alg)) {
        const secret = getJwtSecret();
        try { user = jwt.verify(token, secret, { algorithms: JWT_ALGORITHMS }); } catch (error) { return null; }
    } else if ((alg === 'ES256' || alg === 'RS256') && kid) {
        const entry = await supabaseKey(kid);
        if (!entry || (entry.alg && entry.alg !== alg)) return null;
        try { user = jwt.verify(token, entry.key, { algorithms: [alg], issuer: SUPABASE_ISSUER }); } catch (error) { return null; }
    } else {
        return null;
    }

    if (!user.id && user.sub) user.id = user.sub;
    return user.id ? user : null;
}

async function authMiddleware(req, res, next) {
    if (!req.headers.authorization || !req.headers.authorization.startsWith('Bearer ')) {
        return res.status(401).json({
            success: false,
            message: 'Please login first'
        });
    }

    let user;
    try {
        user = await userFromRequest(req);
    } catch (error) {
        console.error('[auth]', error.message);
        return res.status(500).json({
            success: false,
            message: 'Server authentication is not configured'
        });
    }

    if (!user) {
        return res.status(401).json({
            success: false,
            message: 'Invalid or expired token'
        });
    }
    req.user = user;
    next();
}

authMiddleware.userFromRequest = userFromRequest;

module.exports = authMiddleware;
