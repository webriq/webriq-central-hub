# Test report: task 666 (WebriQ Helpdesk) — PR 1: data, access boundary, separate sign-in

**Date:** 2026-12-17 · **Env:** throwaway Postgres 17 (port 55432, stopped afterwards) for migration 257; local dev server already running on localhost:3000 (signed-out GET probes only); `tsc`, `pnpm build`, `tsx` check scripts.

**Result: PASS with gaps (PR 1 scope).**
- Everything this session could run passed.
- One defect found during testing and fixed: the Helpdesk tab title said "WebriQ Helpdesk | WebriQ Central Hub".
- **Not run:** every check that needs migration 257 applied to a Supabase project, real mailboxes, or signed-in sessions. That covers the end-to-end sign-in, the invite email, removing access, and the staff sign-in regression (AC19). They are listed under "For the user to run".
- **Out of scope:** AC4–AC9 and AC16, AC21–AC27 are PR 2/3 work (Helpdesk pages, staff ticket side, notifications) and were not tested.

## Static and pure checks

| Command | Result |
|---|---|
| `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p .` | PASS (exit 0, no output). Re-run after the title fix. |
| `pnpm build` (`pnpm type-check && next build --webpack`) | PASS. `/helpdesk` (dynamic), the four sign-in pages and the 5 staff API routes are in the route list. |
| `npx tsx _docs/task/666-helpdesk.check.ts` | PASS: returnTo hardening, account marker, exact public paths, tag rule = SQL, every SECURITY DEFINER function revokes public/anon, no "ticket" in 9 client-facing files or the invite email, absolute Helpdesk tab title. |
| `npx tsx _docs/task/508-…check.ts`, `509a`–`509e`, `629` | PASS (no permission regressions). |
| `psql -p 55432 -d h666 -v mig=supabase/migrations/257_helpdesk_client_gateway.sql -f _docs/task/666-helpdesk-rls.sql-check.sql` | PASS ("666 RLS check: all assertions passed"). |
| Migration 257 applied a second time on the same database | PASS (idempotent; only "already exists, skipping" notices). |

## Results

| AC | What was checked | Result |
|---|---|---|
| AC1 | Not end to end (needs migration applied + mailbox). Pieces: invite link builder (`/helpdesk/set-password?token_hash=…&type=recovery`), set-password page renders, Helpdesk sign-in renders. The `/helpdesk` list itself is PR 2 (placeholder now). | PARTIAL |
| AC2 | Signed out: `/helpdesk` and `/helpdesk/requests/abc` → 307 `/helpdesk/login?returnTo=…`; `/dashboard` → 307 `/auth/login`; staff APIs `helpdesk-users` / `helpdesk-tags` → 401. Client-session redirects (client on Hub page → `/helpdesk`; staff on `/helpdesk` → `/dashboard`) are code-reviewed only: they need a session. | PARTIAL |
| AC3 | SQL check: client A doesn't see B's requests; doesn't see requests without `client_visible`, internal comments or their attachments, or deleted-project rows; no tasks / projects / phases / assets rows; every direct client write refused. | PASS (DB) |
| AC10 | SQL check: a removed client sees nothing and every RPC answers `not_a_helpdesk_client`. Ban + forced sign-out (Auth admin) not run. | PARTIAL |
| AC11 | SQL check: `handle_new_hub_user()` creates no `hub_users` row for `account_type = 'client'`. | PASS (DB) |
| AC12 | Code review: `addHelpdeskUser` refuses an email in `hub_users` (case-insensitive, wildcards escaped) before creating anything. Not run against a live DB. | NOT RUN |
| AC13 | Check script scan + rendered sign-in pages: 0 matches for "ticket" on `/helpdesk/login`, `?from=hub`, `/verify`, `/forgot-password`, `/set-password`. | PASS (PR 1 surface) |
| AC14 | SQL check: a test client sees only their own test customer's requests (not another test customer's); `addHelpdeskUser` sets `is_test_user` from `customers.is_test`. Notifications are PR 3. | PASS (DB part) |
| AC15 | Code paths: `/helpdesk` layout probes `helpdesk_rls_applied` → "not switched on yet"; staff section shows the "migration 257 is not applied" state; `tsc` passes. The signed-out sign-in pages load on the dev DB (which doesn't have 257). Signed-in view not run. | PARTIAL |
| AC17 | Code review: the gate refuses staff on the Helpdesk surface before any code email and signs them out; a client on the Hub surface → `/helpdesk/login?from=hub`. The `?from=hub` notice page renders. Not run with real accounts. | NOT RUN |
| AC18 | Signed-out redirect carries `returnTo` (verified). Rejecting `/dashboard`, `//evil.com`, `..` and encoded `..` → `/helpdesk` (check script). `/helpdesk/login/` → 308 `/helpdesk/login`; `/helpdeskx` stays a gated Hub path. Sign-out redirect not run. | PASS (signed-out part) |
| AC19 | Helpdesk forgot-password page renders. **Staff sign-in regression not run** (needs staff credentials). Staff code paths default `surface = "hub"`, and the existing sign-in pages were not edited. | NOT RUN — required before merge |
| AC20 | Code review: an inactive or removed client gets `HELPDESK_CANNOT_SIGN_IN`, the same wording as an unknown email. Not run. | NOT RUN |
| AC4–AC9, AC16, AC21–AC27 | PR 2 / PR 3 features. | OUT OF SCOPE (PR 1) |

### Database checks (SQL check, all PASS)
- **Backfill:** `origin` is set on every row; `client_visible` is set on open email-filed and PM-created tickets, and not on closed tickets or developer-created ones.
- **Seed:** 5 `role_permissions` rows.
- **Who sees what:**
  - Client A vs client B, a test client, a removed client, and staff still pending a role (role `client`, not a Helpdesk account) each see exactly what they should.
  - A pm sees the 3 non-test Helpdesk users.
  - A Test User developer sees only the test customer's users.
  - Permission is configurable: an ungranted developer sees 0; after the grant, 3; a pm with the permission revoked sees 0.
- **RPCs:** create, comment, reopen (closed only, reason required), review (for_client_approval only, note required for changes), tags (normalised, unique, ≤ 100), links (http/https, ≤ 10), mark seen, email updates and contacts each enforce their rules and error codes.
- **Triggers:** the guard ordering holds, so a developer's status change passes `tickets_guard_update`.
- **Mutation probe:** dropping `tickets_client_scope` lets the test client see another test customer's request. That policy is what closes the N7 gap.

## Defect found and fixed during testing
- **Tab title leaked the internal tool name.** The root layout's title template made every Helpdesk tab read "WebriQ Helpdesk | WebriQ Central Hub".
- Fix: both `(helpdesk)/layout.tsx` and `(helpdesk-auth)/layout.tsx` now set `title: { absolute: "WebriQ Helpdesk", template: "%s | WebriQ Helpdesk" }`.
- Re-checked on the dev server: `<title>WebriQ Helpdesk`. A check-script assertion was added, and `tsc` re-run: PASS.

## Observations (not failures)
- The site-wide PWA manifest (`/manifest.json`) is also linked from Helpdesk pages. If a client "installs" the Helpdesk from the browser, it would carry the Hub's app name. That's harmless for PR 1; PR 2 could give `(helpdesk)` its own manifest.
- The sign-in pages render on the client (Suspense around `useSearchParams`), so the raw HTML has only the shell. The text checks rely on the check script's source scan.

## For the user to run (needs migration 257 applied on a Supabase project, a staff PM account, two client mailboxes)
1. **AC19 regression first:** staff sign-in at `/auth/login`, the email code on a new device, forgot password, forced password change, and invite sign-up, all unchanged.
2. **AC1:** customer page › Helpdesk users › Add user → the invite arrives (Helpdesk branding, no "ticket") → set password → sign in at `/helpdesk/login` → code on `/helpdesk/verify` → the `/helpdesk` placeholder shows the customer name → Sign out → `/helpdesk/login`.
3. **AC2 / AC17:** as the client, open `/dashboard` (→ `/helpdesk`) and sign in at `/auth/login` (→ `/helpdesk/login?from=hub`, no code email). As staff, open `/helpdesk` (→ `/dashboard`) and sign in at `/helpdesk/login` (refused, signed out, no code email). As the client, call `/api/v2/...` staff routes and expect 401/403/404.
4. **AC10 / AC20:** Remove access → the client's open tab is signed out on the next request, and signing in again shows the generic message. Restore access → they can sign in with the same password.
5. **AC12:** add a staff member's email (any case) → refused; add an email already used by another customer → refused.
6. **AC18:** signed out, open `/helpdesk/requests/x` → sign in → you land back on that path. Then try `/helpdesk/login?returnTo=//evil.com` → you land on `/helpdesk`.

## Follow-up: sign-in UI polish (user review, 2026-12-17)
- **Logo:** the Helpdesk now uses the Hub's WebriQ logo (`/webriq_logo.webp`, as in `auth-split-shell`) with a "WebriQ **Helpdesk**" wordmark: new shared `src/components/helpdesk/helpdesk-logo.tsx`, used by the sign-in frame and the signed-in header. The custom navy "W" mark (`helpdesk-mark.tsx`) was removed.
- **Vertical centring:** the sign-in card is centred on the screen (`min-h-dvh` flex column + `my-auto`); on short screens it scrolls instead of clipping.
- **Faint "Password" label (bug):** `<html>` always carries `dark` for the Hub, so the shared `PasswordInput` / `OtpInput` / `AuthErrorBanner` used dark-theme tokens on the light Helpdesk card. A `.helpdesk-light` class (globals.css) re-declares the theme tokens in the Helpdesk palette on both Helpdesk roots. The Hub is unchanged.
- **Inputs:** the email fields on the sign-in and forgot-password pages now match the password field (same border and placeholder tokens), get focus on load, and no longer auto-capitalise or spell-check.
- Checked in Chrome on `/helpdesk/login` and `/helpdesk/forgot-password` (signed out). `npx tsx _docs/task/666-helpdesk.check.ts`: PASS. `tsc --noEmit`: PASS.

## Migration 257 applied to tgjpky (2026-12-17, user-approved)
- **Why `supabase db push` failed:** two files were numbered 240 (`escalation_email_recipients` and `hr_leave_work_alerts`). The HR one is now **`258_hr_leave_work_alerts.sql`**, with its rollback renamed to match. Both were already live on tgjpky, and the HR migration is idempotent.
- **Remote audit (read-only queries):** 244–248, 250–256 and the HR migration were already applied by hand but not recorded; 249 (drops `tasks.milestone_id` / `tasklist_id`) and 257 were not applied.
- **Commands run:**
  - `npx supabase migration repair --status applied 244 245 246 247 248 250 251 252 253 254 255 256 258` (history table only)
  - `npx supabase db query --linked -f supabase/migrations/257_helpdesk_client_gateway.sql`
  - `npx supabase migration repair --status applied 257`
- **Verified after applying:**
  - 5 Helpdesk tables, all with RLS on; 6 new `tickets` columns plus `ticket_comments.visibility`.
  - 22 Helpdesk / client-scope policies and 17 `helpdesk_*` functions; anon cannot execute `helpdesk_create_request`; `helpdesk_rls_applied()` returns true.
  - `origin` set on 1413 of 1413 tickets; 4 open tickets backfilled as shown in Helpdesk; 5 permission seed rows.
- **Remaining:** `db push --dry-run` now lists only 249, held back on purpose. Applying it later needs `--include-all`.
- **Next:** the browser checks under "For the user to run" can start (deploy or run PR 1 against tgjpky).

## Live acceptance run on tgjpky (2026-12-17, user + Claude in Chrome, local dev server)
Test customer `WRQ-CUST-7E570628` (TEST – 628 Desk schedule-send fixture). Test client: the user's `+helpdesk` mailbox alias. Staff session: Super Admin + Test User.

| AC | Result | Evidence |
|---|---|---|
| AC1 | PASS (PR 1 scope) | Add user → invite email → `/helpdesk/set-password` → `/helpdesk/verify` (code) → `/helpdesk` placeholder with the customer name. `joined_at` set, status Invited → Active, last sign-in shown. |
| AC2 | PASS | Staff session opening `/helpdesk` → `/dashboard`. Client opening `/dashboard` / `/customers` → `/helpdesk`. |
| AC10 | PASS | Remove access (inline confirm) → `removed_at` set, login banned, 0 sessions left; the client's open tab was signed out. Restore access → Active again, and the same password signed in. |
| AC11 | PASS | The client has no `hub_users` row; profile role `client`, `customer_id` set, `is_test_user` true (N7). |
| AC12 | PASS | Two staff emails (one in uppercase) refused with "This email belongs to a WebriQ team member…", 409, nothing created. |
| AC15 | PASS | The staff section loads with 257 applied (empty states, then the list). |
| AC17 | PASS (client side) | The client signing in at `/auth/login` → `/helpdesk/login?from=hub`, with no code page or code email. Staff refusal at `/helpdesk/login` not run (code-reviewed; DB-checked). |
| AC18 | PASS | Signed out `/helpdesk/requests/test` → `/helpdesk/login?returnTo=…` → after sign-in back on `/helpdesk/requests/test` (404 until PR 2). `//evil.com` covered by the check script. |
| AC19 | PARTIAL | Helpdesk forgot password stays on `/helpdesk/*` (request → verify → set-password). Staff: password + trusted device → `/dashboard` still works (10:55 sign-in). Staff forgot password / forced change not re-run. |
| AC20 | PASS | Removed client sees "We couldn't sign you in". |

**Device trust:** a new browser (fresh Incognito) asked for a code; the browser that had already verified did not. This is the same rule as the Hub.

**Fixed during the run:** after "Send invite" the form closed before the refreshed list arrived, so the list briefly showed "No Helpdesk users yet". The form now stays on "Sending invite…" until the new row is on screen, and Remove / Restore keep the row spinner until the new status shows (`_helpdesk-users-tab.tsx`).

**Observation (pre-existing pattern, not PR 1):** the reset flow passes the email in the query string (`/…/verify?purpose=reset&email=…`), copied from the Hub's `/auth/forgot-password`. A follow-up could keep it out of the URL on both surfaces.

**Left in place:** the test client user (Active) under the TEST customer, for PR 2 testing. Remove it from the customer page when no longer needed.

## Renumbered: Helpdesk migration 257 → 259 (2026-12-17)
- `allen-branch` (task 638) took **257** (`257_sla_policy_versions.sql`, written, not applied). The Helpdesk migration is now **`259_helpdesk_client_gateway.sql`**; 258 is the renumbered HR migration.
- **tgjpky history:** `migration repair --status reverted 257` and `--status applied 259`. Version 257 is free again for Allen's migration, which the next push will apply. 249 is still the only other pending migration.
- Earlier sections of this report say "257" and quote the commands exactly as they were run then; they mean this migration (now 259).
- `main` at af108107 (task 636) changed 5 files, none of which this branch changes, and added no migrations. No merge conflicts expected.
