const mysql = require('mysql2/promise');
require('dotenv').config({ quiet: true });

function buildConfigFromUrl(urlString) {
    const url = new URL(urlString);
    const sslEnabled = url.searchParams.get('ssl') === 'true' || process.env.DB_SSL === 'true';

    return {
        host: url.hostname,
        port: Number(url.port) || 3306,
        user: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
        database: url.pathname.replace(/^\//, ''),
        ssl: sslEnabled ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' } : undefined
    };
}

function buildConfigFromEnv() {
    const databaseUrl = process.env.DATABASE_URL || process.env.MYSQL_URL;
    if (databaseUrl) {
        return buildConfigFromUrl(databaseUrl);
    }

    return {
        host: process.env.DB_HOST || 'localhost',
        port: Number(process.env.DB_PORT) || 3306,
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || 'portfolio_auth',
        ssl: process.env.DB_SSL === 'true'
            ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' }
            : undefined
    };
}

const pool = mysql.createPool({
    ...buildConfigFromEnv(),
    waitForConnections: true,
    connectionLimit: Number(process.env.DB_CONNECTION_LIMIT) || (process.env.VERCEL ? 2 : 10),
    queueLimit: 0,
    enableKeepAlive: true
});

module.exports = pool;
