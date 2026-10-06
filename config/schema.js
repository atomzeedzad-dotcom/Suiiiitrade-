const db = require('./db');
const { hasPersistentDatabaseConfig, isProductionRuntime } = require('./storageMode');

async function ensureDatabaseSchema() {
    if (!hasPersistentDatabaseConfig()) {
        if (isProductionRuntime()) {
            console.warn('Persistent MySQL is not configured. User data will not work in production until env vars are set.');
        }
        return;
    }

    await db.execute(`
        CREATE TABLE IF NOT EXISTS users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            email VARCHAR(255) NOT NULL UNIQUE,
            password VARCHAR(255) NOT NULL,
            reset_token VARCHAR(255) DEFAULT NULL,
            reset_token_expires BIGINT DEFAULT NULL,
            auth_provider VARCHAR(20) DEFAULT 'local',
            google_id VARCHAR(255) DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);

    await db.execute(`
        CREATE TABLE IF NOT EXISTS portfolio_holdings (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id VARCHAR(255) NOT NULL,
            symbol VARCHAR(32) NOT NULL,
            name VARCHAR(255) NOT NULL,
            qty DECIMAL(20, 6) NOT NULL,
            price DECIMAL(20, 6) NOT NULL DEFAULT 0,
            avg_buy_price DECIMAL(20, 6) NOT NULL DEFAULT 0,
            orig_currency VARCHAR(8) NOT NULL DEFAULT 'USD',
            pe_ratio DECIMAL(20, 6) NOT NULL DEFAULT 0,
            eps DECIMAL(20, 6) NOT NULL DEFAULT 0,
            market_cap DECIMAL(24, 2) NOT NULL DEFAULT 0,
            beta DECIMAL(20, 6) NOT NULL DEFAULT 0,
            sector VARCHAR(120) NOT NULL DEFAULT 'Unknown',
            market_cap_cat VARCHAR(80) NOT NULL DEFAULT 'Unknown',
            color VARCHAR(32) NOT NULL DEFAULT '#b7ff00',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY unique_user_symbol (user_id, symbol),
            INDEX idx_portfolio_user (user_id)
        )
    `);

    // Add new columns to existing tables (idempotent)
    try {
        await db.execute(`ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token VARCHAR(255) DEFAULT NULL`);
        await db.execute(`ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_expires BIGINT DEFAULT NULL`);
        await db.execute(`ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider VARCHAR(20) DEFAULT 'local'`);
        await db.execute(`ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id VARCHAR(255) DEFAULT NULL`);
    } catch (e) {
        // Columns may already exist
        console.log('Schema migration note (users):', e.message);
    }

    try {
        await db.execute("ALTER TABLE portfolio_holdings ADD COLUMN portfolio_name VARCHAR(80) NOT NULL DEFAULT 'Main Portfolio' AFTER user_id");
    } catch (e) {
        // already added or error
    }

    try {
        await db.execute("ALTER TABLE portfolio_holdings DROP INDEX unique_user_symbol");
    } catch (e) {
        // index might not exist
    }

    try {
        await db.execute("ALTER TABLE portfolio_holdings MODIFY COLUMN user_id VARCHAR(255) NOT NULL");
    } catch (e) {
        console.log('Schema migration note (user_id):', e.message);
    }

    try {
        await db.execute("ALTER TABLE portfolio_holdings ADD UNIQUE KEY unique_user_portfolio_symbol (user_id, portfolio_name, symbol)");
    } catch (e) {
        // index might already exist
    }
}

module.exports = {
    ensureDatabaseSchema
};
