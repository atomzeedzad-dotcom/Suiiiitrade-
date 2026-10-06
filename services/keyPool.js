// API key pool with health-aware rotation.
//  - Keys come only from an environment variable (comma-separated), re-read on every call so a
//    Vercel env change takes effect on the next cold start without code changes.
//  - Round-robin over healthy keys spreads the free-tier quota evenly.
//  - A key that answers 429 (quota / rate limit) is benched until Retry-After (default 60s);
//    401/403 (revoked / wrong key) is benched for 30 minutes. Other errors don't bench the key.
//  - run(fn) retries the call with the next healthy key, so one exhausted key never fails a request
//    while another key still has quota.
const BENCH_RATE_LIMIT_MS = 60 * 1000;
const BENCH_AUTH_MS = 30 * 60 * 1000;

class KeyPool {
    constructor(envName) {
        this.envName = envName;
        this.index = 0;
        this.benchedUntil = new Map(); // key -> timestamp
        this.stats = new Map();        // key -> { ok, fail }
    }

    keys() {
        return [...new Set((process.env[this.envName] || '').split(',').map((k) => k.trim()).filter(Boolean))];
    }

    healthy() {
        const now = Date.now();
        return this.keys().filter((k) => (this.benchedUntil.get(k) || 0) <= now);
    }

    // Next healthy key (round robin). When every key is benched, the one that recovers first is
    // returned rather than nothing, so a request still has a chance.
    next(exclude = new Set()) {
        const all = this.keys().filter((k) => !exclude.has(k));
        if (!all.length) return null;
        const now = Date.now();
        const ok = all.filter((k) => (this.benchedUntil.get(k) || 0) <= now);
        if (!ok.length) return all.slice().sort((a, b) => (this.benchedUntil.get(a) || 0) - (this.benchedUntil.get(b) || 0))[0];
        const key = ok[this.index % ok.length];
        this.index = (this.index + 1) % 1e9;
        return key;
    }

    success(key) {
        this.benchedUntil.delete(key);
        const s = this.stats.get(key) || { ok: 0, fail: 0 };
        s.ok++;
        this.stats.set(key, s);
    }

    // Returns true when the failure means "try another key".
    failure(key, status, retryAfterSec) {
        const s = this.stats.get(key) || { ok: 0, fail: 0 };
        s.fail++;
        this.stats.set(key, s);
        if (status === 429) {
            const ms = Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? Math.min(retryAfterSec * 1000, 24 * 3600e3) : BENCH_RATE_LIMIT_MS;
            this.benchedUntil.set(key, Date.now() + ms);
            return true;
        }
        if (status === 401 || status === 403) {
            this.benchedUntil.set(key, Date.now() + BENCH_AUTH_MS);
            return true;
        }
        return false;
    }

    // fn(key) must throw an error carrying `status` (and optionally `retryAfter` seconds) on HTTP
    // failure. Tries up to `attempts` distinct keys.
    async run(fn, { attempts = 3 } = {}) {
        const tried = new Set();
        let lastError = null;
        const max = Math.max(1, Math.min(attempts, this.keys().length));
        for (let i = 0; i < max; i++) {
            const key = this.next(tried);
            if (!key) break;
            tried.add(key);
            try {
                const out = await fn(key);
                this.success(key);
                return out;
            } catch (e) {
                lastError = e;
                const status = e.status || (e.response && e.response.status);
                const retryAfter = e.retryAfter != null ? e.retryAfter
                    : e.response && e.response.headers ? parseFloat(e.response.headers['retry-after']) : NaN;
                if (!this.failure(key, status, retryAfter)) throw e;
            }
        }
        if (lastError) throw lastError;
        const err = new Error(`${this.envName} is not configured`);
        err.status = 503;
        throw err;
    }

    status() {
        const now = Date.now();
        const keys = this.keys();
        return {
            configured: keys.length,
            healthy: keys.filter((k) => (this.benchedUntil.get(k) || 0) <= now).length,
            benched: keys.map((k, i) => [k, i]).filter(([k]) => (this.benchedUntil.get(k) || 0) > now).map(([k, i]) => ({
                key: `#${i + 1}`,
                secondsLeft: Math.round(((this.benchedUntil.get(k) || 0) - now) / 1000)
            }))
        };
    }
}

// HTTP error helper for fetch-based callers.
function httpError(status, message, retryAfter) {
    const e = new Error(message || `HTTP ${status}`);
    e.status = status;
    if (retryAfter != null) e.retryAfter = retryAfter;
    return e;
}

module.exports = { KeyPool, httpError };
