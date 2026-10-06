// Small in-memory fixed-window rate limiter (no extra dependency).
// On Vercel each warm instance keeps its own counters, so this is best-effort
// abuse protection, not a hard global quota.

function clientIp(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) return String(forwarded).split(',')[0].trim();
    return req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
}

function rateLimit({ name, windowMs, max }) {
    const hits = new Map();

    const sweep = setInterval(() => {
        const now = Date.now();
        for (const [key, entry] of hits) {
            if (entry.resetAt <= now) hits.delete(key);
        }
    }, windowMs);
    if (sweep.unref) sweep.unref();

    return function rateLimitMiddleware(req, res, next) {
        const key = clientIp(req);
        const now = Date.now();
        let entry = hits.get(key);
        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + windowMs };
            hits.set(key, entry);
        }
        entry.count += 1;

        res.setHeader('RateLimit-Limit', String(max));
        res.setHeader('RateLimit-Remaining', String(Math.max(0, max - entry.count)));

        if (entry.count > max) {
            const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
            res.setHeader('Retry-After', String(retryAfter));
            return res.status(429).json({
                success: false,
                error: `Too many requests (${name}). Please try again in ${retryAfter}s.`,
                message: `Too many requests. Please try again in ${retryAfter}s.`
            });
        }
        return next();
    };
}

module.exports = { rateLimit, clientIp };
