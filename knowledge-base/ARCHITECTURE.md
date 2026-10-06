# Architecture

Last verified: 2026-09-27

## Runtime

- Node.js CommonJS application.
- Express 5 API in server.js with supporting services, middleware, routes, controllers, models, and config.
- Static UI: index.html for login and dashboard.html for the application.
- No React, Vue, frontend build step, or Puppeteer.
- Vercel hosts static pages and routes API requests to server.js.
- Supabase provides browser authentication and persistent notification, link, and cache data.

## Main flow

Browser or messaging channel
→ Express route
→ authentication or webhook verification
→ service
→ external data provider or Supabase
→ normalized response
→ Thai UI or notification message

## Ownership

- server.js and api/: route composition and large legacy route surface.
- services/: market data, statements, valuation, news, notifications, provider keys.
- middleware/: authentication and request protection.
- routes, controllers, models, config/: modular auth, user, and portfolio paths.
- dashboard.html: one large vanilla JavaScript UI.
- index.html: login and registration.
- supabase/*.sql: current notification and channel-link schema.
- database.sql: legacy MySQL user and portfolio schema.

## Change strategy

- Search first with rg.
- Extend an existing service before adding logic to server.js.
- Keep provider-specific data normalization inside services.
- Keep valuation math in valuation services.
- Keep LINE and Messenger formatting aligned through shared content builders.
- Use server.js as the authoritative route list.

