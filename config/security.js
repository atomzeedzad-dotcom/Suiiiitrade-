const { isProductionRuntime } = require('./storageMode');

const DEV_JWT_SECRET = 'dev_secret_change_me';
let warnedAboutDevSecret = false;

// JWT_SECRET must match the Supabase project's JWT secret: the dashboard sends the
// Supabase access_token as `portfolio_token`, and authMiddleware verifies it with this.
function getJwtSecret() {
    const secret = process.env.JWT_SECRET;
    if (secret) return secret;

    if (isProductionRuntime()) {
        const error = new Error('JWT_SECRET is not configured on the server');
        error.code = 'SERVER_MISCONFIGURED';
        throw error;
    }

    if (!warnedAboutDevSecret) {
        console.warn('[security] JWT_SECRET not set - using an insecure development secret.');
        warnedAboutDevSecret = true;
    }
    return DEV_JWT_SECRET;
}

const JWT_ALGORITHMS = ['HS256'];

module.exports = {
    getJwtSecret,
    JWT_ALGORITHMS
};
