# Deployment

Last verified: 2026-09-27

## Platform

- Vercel serves static HTML and runs server.js as the Node API function.
- server.js has a 60-second maximum duration.
- /dashboard routes to dashboard.html.
- /login routes to index.html.
- /valuation routes to valuation-dashboard.html.
- The notification cron calls /api/notify/run at 01:00 UTC daily.

## Environment variable names

Document names only. Never copy values into docs, code, logs, or chat.

- APP_URL
- JWT_SECRET
- SUPABASE_URL
- SUPABASE_SERVICE_ROLE_KEY
- DATABASE_URL and DB_*
- SMTP_*
- GOOGLE_CLIENT_ID
- LINE_LOGIN_CHANNEL_ID
- LINE_LOGIN_CHANNEL_SECRET
- LINE_MESSAGING_CHANNEL_ACCESS_TOKEN
- LINE_MESSAGING_CHANNEL_SECRET
- LINE_ADD_FRIEND_URL
- FMP_API_KEYS
- FINNHUB_API_KEYS
- FRED_API_KEYS
- GEMINI_API_KEYS
- GROQ_API_KEYS
- OPENROUTER_API_KEYS
- QWEN_API_KEYS
- QWEN_MODEL and provider model overrides
- ALLOWED_ORIGINS
- ALLOW_LOCAL_AUTH_FALLBACK
- ALLOW_MOCK_GOOGLE_LOGIN

Check .env.example for the current complete list. Never treat its example values as production credentials.

## Release sequence

1. Confirm the user asked for deployment in the current session.
2. Run collaboration check and obtain review from the other agent for code changes.
3. Run focused checks, then the required broad checks.
4. Confirm required environment variable names exist in Vercel.
5. Run vercel --prod --yes.
6. Record the production URL and inspect deployment logs.
7. Call live endpoints with cache bypass and safe inputs.
8. Never print secret values.

No deploy request means no deploy.

