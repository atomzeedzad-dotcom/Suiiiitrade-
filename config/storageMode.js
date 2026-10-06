function isProductionRuntime() {
    return process.env.NODE_ENV === 'production' || process.env.VERCEL === '1' || process.env.VERCEL === 'true';
}

function hasPersistentDatabaseConfig() {
    return Boolean(
        process.env.DATABASE_URL ||
        process.env.MYSQL_URL ||
        process.env.DB_HOST ||
        process.env.DB_USER ||
        process.env.DB_NAME
    );
}

function allowLocalFallback() {
    if (process.env.ALLOW_LOCAL_AUTH_FALLBACK === 'true') return true;
    if (process.env.ALLOW_LOCAL_AUTH_FALLBACK === 'false') return false;
    return !hasPersistentDatabaseConfig();
}

function persistentStorageRequiredMessage(area) {
    return `${area} requires persistent MySQL storage in production. Configure DATABASE_URL or DB_HOST, DB_USER, DB_PASSWORD, DB_NAME. Local JSON fallback is development-only.`;
}

module.exports = {
    allowLocalFallback,
    hasPersistentDatabaseConfig,
    isProductionRuntime,
    persistentStorageRequiredMessage
};
