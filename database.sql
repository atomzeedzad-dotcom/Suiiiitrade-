CREATE DATABASE IF NOT EXISTS portfolio_auth;
USE portfolio_auth;

CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    password VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portfolio_holdings (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    portfolio_name VARCHAR(80) NOT NULL DEFAULT 'Main Portfolio',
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
    UNIQUE KEY unique_user_portfolio_symbol (user_id, portfolio_name, symbol),
    CONSTRAINT fk_portfolio_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
