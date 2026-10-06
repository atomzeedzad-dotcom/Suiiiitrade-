# Messenger Account Linking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Let a signed-in Portfolio Pro user link a Messenger conversation to their existing Google/Supabase account without changing login.

**Architecture:** The API issues an expiring one-time code and stores only its hash in Supabase. A signed Meta webhook consumes the code from a Page message and records the Page-scoped sender ID. Profile settings show link status and allow unlinking. Responses use the Page token only inside the standard messaging window; ongoing alerts need a separate Meta-approved opt-in.

**Tech Stack:** Express 5, Supabase Postgres, Meta Messenger Platform, vanilla JS.

---

### Task 1: Database
- [ ] Add `supabase/messenger.sql` with private code and link tables, uniqueness constraints, and RLS.
- [ ] Run the SQL in the Supabase SQL editor; confirm both tables exist.

### Task 2: API and webhook
- [ ] Add a Messenger service that creates hashed codes, consumes them once, tracks links, and sends a short reply through the Meta Send API.
- [ ] Add authenticated create/status/unlink endpoints to `server.js` and pass verified inbound webhook events to the service.
- [ ] Verify malformed signatures fail, a valid code links exactly once, and unlink clears the link.

### Task 3: Profile UI
- [ ] Add Messenger status and connect controls to the profile modal in `dashboard.html`.
- [ ] Show the one-time code and a Page link, then poll status while the dialog is open.
- [ ] Verify signed-in and signed-out behavior, expiry, and error text in Thai.

### Task 4: Operational handoff
- [ ] Subscribe the Meta Page to `messages` after the handler is deployed.
- [ ] Test with a Meta app tester/Page administrator account and a fresh one-time code.
- [ ] Implement approved opt-in and server-side alert scheduling as a separate phase before describing long-term Messenger alerts as active.
