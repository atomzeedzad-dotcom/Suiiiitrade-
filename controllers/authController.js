const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { createUser, findUserByEmail, findUserByEmailOrName, setResetToken, findUserByResetToken, updatePassword, findOrCreateGoogleUser } = require('../models/userModel');
const { getJwtSecret } = require('../config/security');
const { isProductionRuntime } = require('../config/storageMode');

// Only return internal error details outside production.
function errorDetail(error) {
    return isProductionRuntime() ? undefined : error.message;
}

// Dev-only mock Google login: opt-in locally, never enabled on Vercel/production.
function mockGoogleLoginAllowed() {
    return !isProductionRuntime() && process.env.ALLOW_MOCK_GOOGLE_LOGIN === 'true';
}

function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// Only a hash of the reset token is stored, so a leaked users table cannot reset passwords.
function hashResetToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

function createToken(user) {
    return jwt.sign(
        { id: user.id, email: user.email },
        getJwtSecret(),
        { expiresIn: '1d', algorithm: 'HS256' }
    );
}

async function register(req, res) {
    try {
        const { name, email, password } = req.body;

        if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string' || !name.trim() || !email || !password) {
            return res.status(400).json({
                success: false,
                message: 'Name, email and password are required'
            });
        }

        if (!isValidEmail(email)) {
            return res.status(400).json({
                success: false,
                message: 'Email format is invalid'
            });
        }

        if (password.length < 6) {
            return res.status(400).json({
                success: false,
                message: 'Password must be at least 6 characters'
            });
        }

        const existingUser = await findUserByEmail(email);
        if (existingUser) {
            return res.status(409).json({
                success: false,
                message: 'Email already exists'
            });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const user = await createUser({ name, email, hashedPassword });
        const token = createToken(user);

        return res.status(201).json({
            success: true,
            message: 'Register success',
            token,
            user
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Server error',
            error: errorDetail(error)
        });
    }
}

async function login(req, res) {
    try {
        const { email, password, identifier } = req.body;
        const loginId = identifier || email;

        if (typeof loginId !== 'string' || typeof password !== 'string' || !loginId || !password) {
            return res.status(400).json({
                success: false,
                message: 'Email/Username and password are required'
            });
        }

        const user = await findUserByEmailOrName(loginId);
        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Invalid email/username or password'
            });
        }

        // Don't allow password login for google-only accounts
        if (user.password === 'GOOGLE_AUTH_NO_PASSWORD') {
            return res.status(401).json({
                success: false,
                message: 'This account uses Google login. Please sign in with Google.'
            });
        }

        const passwordIsCorrect = await bcrypt.compare(password, user.password);
        if (!passwordIsCorrect) {
            return res.status(401).json({
                success: false,
                message: 'Invalid email/username or password'
            });
        }

        const token = createToken(user);

        return res.json({
            success: true,
            message: 'Login success',
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email
            }
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Server error',
            error: errorDetail(error)
        });
    }
}

async function forgotPassword(req, res) {
    try {
        const { email } = req.body;
        if (typeof email !== 'string' || !email) {
            return res.status(400).json({ success: false, message: 'Email is required' });
        }

        const user = await findUserByEmail(email);
        if (!user) {
            // Don't reveal if email exists or not
            return res.json({ success: true, message: 'If that email is registered, a reset link has been sent.' });
        }

        const resetToken = crypto.randomBytes(32).toString('hex');
        const expires = Date.now() + 3600000; // 1 hour
        await setResetToken(email, hashResetToken(resetToken), expires);

        const appUrl = process.env.APP_URL || `http://localhost:${process.env.PORT || 3002}`;
        const resetLink = `${appUrl}/reset-password?token=${resetToken}`;

        // Try to send email
        if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
            const transporter = nodemailer.createTransport({
                host: process.env.SMTP_HOST,
                port: parseInt(process.env.SMTP_PORT || '587'),
                secure: process.env.SMTP_PORT === '465',
                auth: {
                    user: process.env.SMTP_USER,
                    pass: process.env.SMTP_PASS
                }
            });

            await transporter.sendMail({
                from: `"Portfolio Pro" <${process.env.SMTP_USER}>`,
                to: email,
                subject: 'Reset your password — Portfolio Pro',
                html: `
                    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 32px; background: #09090b; color: #fff; border-radius: 12px;">
                        <h2 style="margin: 0 0 16px; color: #fff;">Password Reset</h2>
                        <p style="color: #a1a1aa;">Click the button below to reset your password. This link expires in 1 hour.</p>
                        <a href="${resetLink}" style="display: inline-block; margin: 24px 0; padding: 14px 28px; background: #fff; color: #000; text-decoration: none; border-radius: 8px; font-weight: 700;">Reset Password</a>
                        <p style="color: #71717a; font-size: 12px;">If you didn't request this, you can safely ignore this email.</p>
                    </div>
                `
            });

            return res.json({ success: true, message: 'Reset link sent to your email.' });
        } else if (!isProductionRuntime()) {
            // Dev mode only: log the link and return it so it can be tested without SMTP.
            console.log(`\n🔑 Password Reset Link (dev mode): ${resetLink}\n`);
            return res.json({ success: true, message: 'Reset link sent to your email.', devResetLink: resetLink });
        } else {
            // Production without SMTP: never expose the reset token in the response.
            console.error('forgotPassword: SMTP is not configured; reset email was not sent.');
            return res.json({ success: true, message: 'If that email is registered, a reset link has been sent.' });
        }
    } catch (error) {
        console.error('forgotPassword error:', error);
        return res.status(500).json({ success: false, message: 'Server error', error: errorDetail(error) });
    }
}

async function resetPassword(req, res) {
    try {
        const { token, password } = req.body;
        if (typeof token !== 'string' || typeof password !== 'string' || !token || !password) {
            return res.status(400).json({ success: false, message: 'Token and new password are required' });
        }
        if (password.length < 6) {
            return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
        }

        const user = await findUserByResetToken(hashResetToken(token));
        if (!user) {
            return res.status(400).json({ success: false, message: 'Invalid or expired reset token' });
        }

        if (Date.now() > user.reset_token_expires) {
            return res.status(400).json({ success: false, message: 'Reset token has expired. Please request a new one.' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        await updatePassword(user.id, hashedPassword);

        return res.json({ success: true, message: 'Password has been reset successfully.' });
    } catch (error) {
        console.error('resetPassword error:', error);
        return res.status(500).json({ success: false, message: 'Server error', error: errorDetail(error) });
    }
}

async function googleLogin(req, res) {
    try {
        const { credential, clientId } = req.body;
        
        const googleClientId = process.env.GOOGLE_CLIENT_ID;
        if (!googleClientId) {
            // Dev/Mock mode fallback (local development only, opt-in via ALLOW_MOCK_GOOGLE_LOGIN=true).
            // Never enabled in production: it would let anyone log in as any email.
            if (mockGoogleLoginAllowed() && typeof credential === 'string' && credential.startsWith('mock_token_')) {
                const payloadStr = credential.replace('mock_token_', '');
                try {
                    const payload = JSON.parse(Buffer.from(payloadStr, 'base64').toString('utf8'));
                    const { sub: googleId, email, name } = payload;
                    
                    const user = await findOrCreateGoogleUser({ googleId, email, name });
                    const authToken = createToken(user);
                    
                    return res.json({
                        success: true,
                        message: user.isNew ? 'Google account created (Mock)' : 'Google login success (Mock)',
                        token: authToken,
                        user: { id: user.id, name: user.name, email: user.email }
                    });
                } catch (e) {
                    return res.status(400).json({ success: false, message: 'Invalid mock credential payload' });
                }
            }
            return res.status(501).json({ success: false, message: 'Google login is not configured on this server' });
        }

        if (!credential || typeof credential !== 'string') {
            return res.status(400).json({ success: false, message: 'Missing Google credential' });
        }

        const { OAuth2Client } = require('google-auth-library');
        const client = new OAuth2Client(googleClientId);
        
        const ticket = await client.verifyIdToken({
            idToken: credential,
            audience: googleClientId
        });
        const payload = ticket.getPayload();
        const { sub: googleId, email, name, email_verified: emailVerified } = payload;
        if (!email || emailVerified !== true) {
            return res.status(401).json({ success: false, message: 'Google account email is not verified' });
        }

        const user = await findOrCreateGoogleUser({ googleId, email, name });
        const authToken = createToken(user);

        return res.json({
            success: true,
            message: user.isNew ? 'Google account created' : 'Google login success',
            token: authToken,
            user: { id: user.id, name: user.name, email: user.email }
        });
    } catch (error) {
        console.error('googleLogin error:', error);
        return res.status(401).json({ success: false, message: 'Google authentication failed', error: errorDetail(error) });
    }
}

module.exports = {
    login,
    register,
    forgotPassword,
    resetPassword,
    googleLogin
};
