const db = require('../config/db');
const fs = require('fs');
const path = require('path');
const { allowLocalFallback, persistentStorageRequiredMessage } = require('../config/storageMode');

const dataDir = process.env.VERCEL
    ? '/tmp'
    : path.join(__dirname, '..', 'data');
const usersFile = path.join(dataDir, 'users.json');

function databaseLooksUnavailable(error) {
    const unavailableCodes = new Set([
        'ECONNREFUSED',
        'ER_BAD_DB_ERROR',
        'ER_NO_SUCH_TABLE',
        'ER_ACCESS_DENIED_ERROR',
        'PROTOCOL_CONNECTION_LOST'
    ]);

    return unavailableCodes.has(error.code) || !error.message;
}

function ensureLocalStore() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!fs.existsSync(usersFile)) {
        fs.writeFileSync(usersFile, '[]');
    }
}

function readLocalUsers() {
    ensureLocalStore();
    return JSON.parse(fs.readFileSync(usersFile, 'utf8'));
}

function writeLocalUsers(users) {
    ensureLocalStore();
    fs.writeFileSync(usersFile, JSON.stringify(users, null, 2));
}

function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
}

function localFindUserByEmail(email) {
    const targetEmail = normalizeEmail(email);
    return readLocalUsers().find(user => normalizeEmail(user.email) === targetEmail) || null;
}

function localFindUserById(id, email = null) {
    const users = readLocalUsers();
    let found = users.find(user => String(user.id) === String(id));
    if (!found && email) {
        found = {
            id: Number(id),
            name: email.split('@')[0],
            email: email,
            password: 'oauth_mock_password_healed',
            created_at: new Date().toISOString()
        };
        users.push(found);
        writeLocalUsers(users);
    }
    return found;
}

function localCreateUser({ name, email, hashedPassword }) {
    const users = readLocalUsers();
    const targetEmail = normalizeEmail(email);

    if (users.some(user => normalizeEmail(user.email) === targetEmail)) {
        const error = new Error('Email already exists');
        error.code = 'LOCAL_DUPLICATE_EMAIL';
        throw error;
    }

    const nextId = Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1000000);
    const user = {
        id: nextId,
        name,
        email: targetEmail,
        password: hashedPassword,
        created_at: new Date().toISOString()
    };

    users.push(user);
    writeLocalUsers(users);

    return {
        id: user.id,
        name: user.name,
        email: user.email
    };
}

function localUpdateUser(id, { name }, email = null) {
    const users = readLocalUsers();
    let userIndex = users.findIndex(user => String(user.id) === String(id));
    if (userIndex === -1) {
        const newUser = {
            id: Number(id),
            name: name,
            email: email || `user_${id}@example.com`,
            password: 'oauth_mock_password_healed',
            created_at: new Date().toISOString()
        };
        users.push(newUser);
        writeLocalUsers(users);
        userIndex = users.length - 1;
    } else {
        users[userIndex].name = name;
        writeLocalUsers(users);
    }
    return {
        id: users[userIndex].id,
        name: users[userIndex].name,
        email: users[userIndex].email
    };
}

function warnAboutFallback(error) {
    if (databaseLooksUnavailable(error)) {
        if (!allowLocalFallback()) {
            const persistentError = new Error(persistentStorageRequiredMessage('User accounts'));
            persistentError.code = 'PERSISTENT_STORAGE_REQUIRED';
            throw persistentError;
        }
        console.warn(`MySQL unavailable, using local data/users.json fallback: ${error.code || error.message || 'unknown error'}`);
        return;
    }

    throw error;
}

async function findUserByEmail(email) {
    try {
        const [rows] = await db.execute(
            'SELECT id, name, email, password FROM users WHERE email = ? LIMIT 1',
            [normalizeEmail(email)]
        );

        return rows[0] || null;
    } catch (error) {
        warnAboutFallback(error);
        return localFindUserByEmail(email);
    }
}

async function findUserById(id, email = null) {
    try {
        const [rows] = await db.execute(
            'SELECT id, name, email, created_at FROM users WHERE id = ? LIMIT 1',
            [id]
        );

        return rows[0] || null;
    } catch (error) {
        warnAboutFallback(error);
        const user = localFindUserById(id, email);
        if (!user) return null;

        return {
            id: user.id,
            name: user.name,
            email: user.email,
            created_at: user.created_at
        };
    }
}

async function createUser({ name, email, hashedPassword }) {
    try {
        const [result] = await db.execute(
            'INSERT INTO users (name, email, password) VALUES (?, ?, ?)',
            [name, normalizeEmail(email), hashedPassword]
        );

        return {
            id: result.insertId,
            name,
            email: normalizeEmail(email)
        };
    } catch (error) {
        warnAboutFallback(error);
        return localCreateUser({ name, email, hashedPassword });
    }
}

async function updateUser(id, { name }, email = null) {
    try {
        await db.execute(
            'UPDATE users SET name = ? WHERE id = ?',
            [name, id]
        );
        return { id, name };
    } catch (error) {
        warnAboutFallback(error);
        return localUpdateUser(id, { name }, email);
    }
}

function localFindUserByEmailOrName(identifier) {
    const cleanId = String(identifier || '').trim().toLowerCase();
    const users = readLocalUsers();
    // An exact email match always wins over a display-name match.
    return users.find(user => normalizeEmail(user.email) === cleanId) ||
        users.find(user => String(user.name || '').trim().toLowerCase() === cleanId) ||
        null;
}

async function findUserByEmailOrName(identifier) {
    try {
        const [rows] = await db.execute(
            // Prefer an email match so a user whose display name equals someone
            // else's email cannot shadow that account at login.
            'SELECT id, name, email, password FROM users WHERE email = ? OR name = ? ORDER BY (email = ?) DESC, id ASC LIMIT 1',
            [identifier, identifier, identifier]
        );
        return rows[0] || null;
    } catch (error) {
        warnAboutFallback(error);
        return localFindUserByEmailOrName(identifier);
    }
}

async function setResetToken(email, token, expires) {
    try {
        await db.execute(
            'UPDATE users SET reset_token = ?, reset_token_expires = ? WHERE email = ?',
            [token, expires, normalizeEmail(email)]
        );
    } catch (error) {
        warnAboutFallback(error);
        const users = readLocalUsers();
        const targetEmail = normalizeEmail(email);
        const user = users.find(u => normalizeEmail(u.email) === targetEmail);
        if (user) {
            user.reset_token = token;
            user.reset_token_expires = expires;
            writeLocalUsers(users);
        }
    }
}

async function findUserByResetToken(token) {
    try {
        const [rows] = await db.execute(
            'SELECT id, name, email, reset_token_expires FROM users WHERE reset_token = ? LIMIT 1',
            [token]
        );
        return rows[0] || null;
    } catch (error) {
        warnAboutFallback(error);
        return readLocalUsers().find(u => u.reset_token === token) || null;
    }
}

async function updatePassword(userId, hashedPassword) {
    try {
        await db.execute(
            'UPDATE users SET password = ?, reset_token = NULL, reset_token_expires = NULL WHERE id = ?',
            [hashedPassword, userId]
        );
    } catch (error) {
        warnAboutFallback(error);
        const users = readLocalUsers();
        const user = users.find(u => String(u.id) === String(userId));
        if (user) {
            user.password = hashedPassword;
            user.reset_token = null;
            user.reset_token_expires = null;
            writeLocalUsers(users);
        }
    }
}

async function findOrCreateGoogleUser({ googleId, email, name }) {
    const targetEmail = normalizeEmail(email);
    try {
        // Check if user exists with this email
        const [rows] = await db.execute(
            'SELECT id, name, email, auth_provider, google_id FROM users WHERE email = ? LIMIT 1',
            [targetEmail]
        );
        if (rows[0]) {
            // Link google_id if not already linked
            if (!rows[0].google_id) {
                await db.execute(
                    'UPDATE users SET google_id = ?, auth_provider = CASE WHEN auth_provider = \'local\' THEN \'both\' ELSE auth_provider END WHERE id = ?',
                    [googleId, rows[0].id]
                );
            }
            return { id: rows[0].id, name: rows[0].name, email: rows[0].email, isNew: false };
        }
        // Create new user with Google auth
        const [result] = await db.execute(
            'INSERT INTO users (name, email, password, auth_provider, google_id) VALUES (?, ?, ?, ?, ?)',
            [name, targetEmail, 'GOOGLE_AUTH_NO_PASSWORD', 'google', googleId]
        );
        return { id: result.insertId, name, email: targetEmail, isNew: true };
    } catch (error) {
        warnAboutFallback(error);
        // Local fallback
        const users = readLocalUsers();
        let existing = users.find(u => normalizeEmail(u.email) === targetEmail);
        if (existing) {
            if (!existing.google_id) {
                existing.google_id = googleId;
                existing.auth_provider = existing.auth_provider === 'local' ? 'both' : existing.auth_provider;
                writeLocalUsers(users);
            }
            return { id: existing.id, name: existing.name, email: existing.email, isNew: false };
        }
        const nextId = Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1000000);
        const newUser = {
            id: nextId, name, email: targetEmail,
            password: 'GOOGLE_AUTH_NO_PASSWORD',
            auth_provider: 'google', google_id: googleId,
            created_at: new Date().toISOString()
        };
        users.push(newUser);
        writeLocalUsers(users);
        return { id: nextId, name, email: targetEmail, isNew: true };
    }
}

module.exports = {
    createUser,
    findUserByEmail,
    findUserById,
    updateUser,
    findUserByEmailOrName,
    setResetToken,
    findUserByResetToken,
    updatePassword,
    findOrCreateGoogleUser
};
