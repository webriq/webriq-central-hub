# Test Report — 572: Desk Inbox Forward (whole thread or one message)

**Date:** 2026-12-07
**Task:** `_docs/task/572-desk-inbox-forward-email.md`
**Result:** BLOCKED for the live checks (local Zoho Mail refresh token rejected; see Live attempt). PASS for everything that can run without sending email. The checks that send real email (A5–A7, A9–A11), the developer-role 403 (A3) and the >20 MB 413 (A8) are **Deferred**. Nothing was sent and no rows were written during this run.

## Environment
- Local `next dev` on `http://localhost:3000`, against the `.env` Supabase project (`tgjpky…`). This is real data, so every call below was chosen to be rejected **before** any send or insert.
- Chrome via Claude in Chrome, signed in by the user as a **super_admin**.
- Ticket pages mark a thread read for the whole team (task 490). Message IDs were therefore scraped by `fetch()`ing ticket HTML (no scripts run). The one ticket opened in the browser (`6b6251d9…`, #20994) had `unreadCount: 0` before opening.
- No git commands run.

## Static / pure checks
| Command | Baseline | Now |
|---|---|---|
| `npx tsx _docs/task/572-forward.check.ts` | missing | PASS (re-run at the end of this stage) |
| `npx tsc --noEmit` | exit 0 | exit 0 (re-run at the end of this stage) |
| `npx eslint` on the 7 changed source files | — | PASS (implement + simplify stages) |
| `pnpm build` (webpack) | — | PASS (implement stage) |

The self-check asserts real output (forward HTML, subject, recipient parsing), not source text.

## Results (acceptance criteria)
| # | Result | Evidence |
|---|---|---|
| A1 | PASS | `572 forward checks: PASS` |
| A2 | PASS | tsc exit 0; build PASS |
| A3 | PASS (no session) / **SKIPPED** (developer) | Implement stage: `curl -X POST …/forward` with no session → `401 {"error":"Unauthorized"}`. Developer → 403 not run: no developer session available. The role gate is the same code as `/reply`'s. |
| A4 | PASS | In-page `fetch` POSTs to `/api/desk/tickets/6b6251d9-…/forward` as super_admin: `{to:[]}` → 400 "Add at least one To recipient"; `{}` → 400 same; `{to:["not-an-email"]}` → 400 "Invalid email address: not-an-email"; `messageId:"abc"` → 400 "Invalid message id"; a client message from ticket `80986a74…` (`73fc3ccc…`) → 404 "Message not found"; the ticket's own Private note `9b2d317f-dadd-49f8-80fe-449dd7557081` → 404 "Message not found"; ticket id `nope` → 400. |
| A5 | **Deferred** | Needs a real send to an inbox the tester owns. Step: open a ticket with 3+ public messages and a Private note → header Forward → To = own address → Forward. Expect `Fwd: <subject>`, all public messages oldest-first, no note text, a Private "Forwarded … to …" row in Comments. |
| A6 | **Deferred** | Same, per-message Forward on a customer message with a file attachment (e.g. ticket `80986a74…` has one). **This is the first live test of the Zoho attachment upload.** |
| A7 | **Deferred** | Per-message Forward on a staff reply; expect the "To:" line in the forwarded block. UI part PASS: the button exists on the staff message ("Forward the message from WebriQ"). |
| A8 | **SKIPPED** | No ticket with > 20 MB of attachments found in the 14 scanned; seeding one would write to real data. |
| A9 | **Deferred** | Needs a `channel='stackshift'` ticket and a real send; then check no new `stackshift_outbox` row. |
| A10 | PASS (UI) / **Deferred** (send) | Reply composer on #20994: To chip = the contact (`bbinder@…`), hint "Threads onto the latest message…", button "Send" — unchanged. The send itself isn't tested (it emails the customer). The `/reply` logic change is only moved imports; `parseRecipients` and the `[image]` swap are covered by A1. |
| A11 | **Deferred** | After A5: `select first_response_at, unread_count from inbox where id = '<ticket>'` should be unchanged. |
| A12 | PASS | On #20994: header "Forward" (`aria-label` "Forward the whole conversation") + one per thread message ("Forward the message from WebriQ", "… from Blair Binder"); none on the Private note. All `tabIndex 0`, all enabled. The per-message composer shows "Forwarding the message from Blair Binder, Aug 25, 2026, 4:25 AM", To empty ("Add email address"), note placeholder "Add a note (optional)…". "Forward the whole conversation instead" switches the heading to "Forwarding the whole conversation (2 messages)". Clicking Forward with an empty To shows the red inline error (rgb 192,57,43) and sends nothing. Cancel closes the composer and both message Forward buttons come back. The Send spinner (in-flight state) wasn't seen, since nothing was sent. |

Screenshot of the composer with the empty-To error: `/var/folders/fl/98msvxpn1_710bjx50tt3m640000gn/T/claude-chrome-screenshots-MeFBwZ/screenshot-1796632599218-0.jpg`

## Defects found
- None in this stage. (The simplify stage fixed the Forward button being disabled while To was empty.)

## What's still needed before Approved
1. One real forward of a message **with an attachment** to an address the tester owns (A6). This decides whether the Zoho attachment upload works.
2. One whole-conversation forward (A5), then the A11 query on that ticket.
3. Optional: developer-role 403 (A3), a StackShift ticket (A9).

## Live attempt (2026-12-07, user approved sending to their own address)
- Baseline before sending (from the page payload, no scripts run): ticket `80986a74…` unread 0, first response null, 0 comment rows; ticket `6b6251d9…` unread 0, first response `2026-08-24T20:25:17+00:00`.
- A6 call: `POST /api/desk/tickets/80986a74-…/forward` `{to:[<user's address>], note, messageId:"73fc3ccc-efd0-4875-aab5-8e04e601402e"}` → **502** `{"error":"Zoho Mail OAuth is not configured — cannot call Zoho Mail API"}`.
- Failed closed as designed: no email, ticket still 0 comment rows and unread 0 afterwards. A5 was not attempted because it would fail the same way.
- Cause (verified, **not** a 572 defect): the local `.env` has `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_MAIL_REFRESH_TOKEN`, `ZOHO_MAIL_ACCOUNT_ID` and `ZOHO_MAIL_FROM_ADDRESS` set, but `POST https://accounts.zoho.com/oauth/v2/token` (refresh_token grant) returns **HTTP 200 `{"error":"invalid_code"}`**. The local refresh token is revoked/invalid (or belongs to another Zoho data centre). Local Reply sends fail the same way.
- Side note for a follow-up (out of scope here): `getZohoMailAccessToken()` treats a 200-with-`error` body as "no token" and logs nothing, so the route's message says "not configured" instead of "refresh token rejected".

### To unblock
1. Run A5/A6/A11 on a deployed environment that has a working Zoho Mail token (preview/staging or production after merge), **or**
2. Put a fresh Zoho Mail refresh token in the local `.env` yourself (the Hub never writes `.env`), then re-run: A6 on `80986a74…` / message `73fc3ccc…`, A5 whole conversation on `6b6251d9…`, then compare unread / first response with the baseline above.
