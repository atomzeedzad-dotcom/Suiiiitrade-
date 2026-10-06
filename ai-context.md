> **OBSOLETE (2026-09):** this file predates the current architecture (real Supabase auth, `/api/statements` from Yahoo, key pools, redesigned UI). Use `AGENTS.md` as the source of truth.

# AI Context - Project Summary
*Load this file as primary context for any new coding tasks to understand the architecture quickly.*

**Project:** Real Balance Sheet Pro (Portfolio App)
**Stack:** Vanilla JS, HTML, Tailwind CSS, Express (Node.js), Vercel Serverless.

## Core Directives
1. **No React/Vue:** The frontend is entirely Vanilla JS inside `index.html` and `login.html`.
2. **No Heavy Binaries:** Scraping is done via `axios` and `cheerio` in `server.js`. `puppeteer` is strictly forbidden due to Vercel's 50MB serverless limit.
3. **Data Sources:** 
   *   Quotes/News = Yahoo Finance (`yahoo-finance2`).
   *   Financials = `StockAnalysis.com` (fallback to `SEC EDGAR`).
   *   **CRITICAL RULE:** Financials must NEVER be sourced from Yahoo Finance.
4. **Auth System:** Currently mocked using `localStorage` on the client side (`login.html`). Any portfolio saving relies on `localStorage.mock_portfolios[email]`.

## Knowledge Base Map
If you need deep details on specific areas, read the corresponding files:
*   [Project Overview](file:///C:/Users/atomt/.gemini/antigravity/scratch/portfolio-app/knowledge-base/project-overview.md)
*   [Folder Structure](file:///C:/Users/atomt/.gemini/antigravity/scratch/portfolio-app/knowledge-base/folder-structure.md)
*   [Components & UI](file:///C:/Users/atomt/.gemini/antigravity/scratch/portfolio-app/knowledge-base/components-reference.md)
*   [API Endpoints](file:///C:/Users/atomt/.gemini/antigravity/scratch/portfolio-app/knowledge-base/api-reference.md)
*   [Database (Mock & Planned)](file:///C:/Users/atomt/.gemini/antigravity/scratch/portfolio-app/knowledge-base/database-reference.md)
*   [Coding Patterns & Workarounds](file:///C:/Users/atomt/.gemini/antigravity/scratch/portfolio-app/knowledge-base/coding-patterns.md)
*   [Business & Routing Rules](file:///C:/Users/atomt/.gemini/antigravity/scratch/portfolio-app/knowledge-base/business-rules.md)
*   [Development & Troubleshooting](file:///C:/Users/atomt/.gemini/antigravity/scratch/portfolio-app/knowledge-base/development-guide.md)
