# 666: WebriQ Helpdesk — client gateway for requests

**Created:** 2026-12-17
**Priority:** HIGH
**Type:** feature + migration
**Recommended Tier:** deep (new user class, RLS for clients, security boundary between staff and client data)
**Status:** Testing — PR 1 (data + access + sign-in) implemented 2026-12-17; PR 2 (Helpdesk pages) and PR 3 (staff side + notifications) not started

---

## Overview

Clients get their own logged-in space, **WebriQ Helpdesk**, at `/helpdesk`. Super Admins, Admins and PMs (incl. the AI Steward, who is a `pm`) add client users by email and assign them to a customer. Several people can belong to one customer (e.g. `chris@ufpinternational.com` today, `mike@ufpinternational.com` next week, both under UFP), and each of them sees the same customer's requests.

In the Helpdesk a client can:

- see the requests of their customer and their progress (status changes, our replies)
- send a new request (support, development or change request), which becomes a **ticket** on our side
- add tags, which are saved to the customer so they can be picked next time (e.g. Veteran Roofs: "External", "Internal" for chatbot files)
- upload files (PDF, Word, images, videos) and add links
- reply to our comments or add more instructions
- reopen a closed request

Tickets filed from a Desk email (Helpdesk mailbox) or created by a PM/admin also show up in the customer's Helpdesk. Tasks (build-phase work) never show.

**Wording rule:** the Helpdesk never says "ticket". It says **request**. Staff pages keep saying "ticket".

### Decisions (2026-12-17, via AskUserQuestion)

| # | Decision |
|---|---|
| D1 | **Comments: chosen per comment.** The staff comment box on a Helpdesk-visible ticket gets two modes, **Reply to client** and **Internal note** (default). Only "Reply to client" comments show in the Helpdesk. |
| D2 | **Visibility: flagged tickets only.** New `tickets.client_visible`. On by default for Helpdesk requests, tickets filed from a Desk email, and tickets a PM/admin creates (they can untick it). Off for tickets developers create. Backfill: only **open** (not closed) tickets that were filed from an email (`source_inbox_id is not null`) or created by a pm/admin/super_admin get the flag. |
| D3 | **Project: client picks.** The new-request form asks "Which website or product is this about?" listing the customer's active projects; with one project it is chosen and the question is hidden. |
| D4 | **Address: `/helpdesk` in the Hub app.** Client users are always sent to `/helpdesk` and can never open Hub pages. A subdomain can come later (proxy host rewrite) without rework. |
| D5 | **Separate Helpdesk sign-in (2026-12-17, follow-up).** Clients sign in at **`/helpdesk/login`**, a WebriQ Helpdesk–branded page, not the Hub's `/auth/login`. The whole client auth flow stays under `/helpdesk/*` (code check, forgot password, set password from the invite). Same Supabase accounts and the same server-side gates (lockout, deactivation/ban, OTP device check) as staff — only the pages, copy and redirects differ. Staff signing in at `/helpdesk/login` are refused; clients who reach the Hub login are sent to the Helpdesk login. |

UI/UX review enhancements (2026-12-17, via AskUserQuestion — all accepted):

| # | Decision |
|---|---|
| D6 | **Approve / Request changes** on "Ready for your review" (`for_client_approval`). **Looks good** → status `ready_to_merge` (client sees In progress, helper "Thanks — we're putting your approved changes live."). **Request changes** (note required) → status `in_progress`, note saved as a client comment. Both notify the assignees + project owner. The client never records a Team Performance outcome: the exit from `for_client_approval` is written by the status trigger (217) and its `acceptance_reviews` row stays "missing" for the project owner PM to record (523's late path, D5 there). The staff ticket shows "Client approved on Dec 18" / "Client asked for changes on Dec 18" to prefill that choice. |
| D7 | **Sent by + Mine filter.** Every request shows who sent it: the client user's first name + last initial, "By email" (filed from the Desk inbox) or "Added by WebriQ" (staff-created). List gets a **Sent by** column and a **Mine / Everyone** switch (default Everyone). |
| D8 | **New-reply markers.** A blue dot + "New" label on list rows (and a count on the tab) when a client-visible reply or client-facing status change happened since that user last opened the request. Per user, not shared. |
| D9 | **Draft autosave** of the new-request form in the browser (`localStorage`, keyed by user id, 1 s debounce, cleared on send, 7-day expiry). Files are not kept (browser limit): the restore banner says "Your files weren't kept — add them again." |
| D10 | **Show their WebriQ contact.** The project owner (the `project_members.is_owner` PM of the request's project, else none) shown as "Your WebriQ contact: Alex R." with their work email (mailto) on the request page side panel and in the account menu (one per project). Nothing shown when there is no owner. |
| D11 | **Email on/off per client user** (`helpdesk_users.email_updates`, default on). Account menu → **Email updates** switch; every client email footer links to `/helpdesk/account`. Invites and sign-in codes are always sent. |
| D12 | **Expected reply time** on Received requests: "We usually reply within 1 business day." Fixed copy in one constant (`HELPDESK_REPLY_EXPECTATION`) until SLA policies (task 513) can drive it. |

Non-blocking defaults (change at review if wanted):

| # | Default |
|---|---|
| N1 | Who manages client users: new permission key `helpdesk.manage_client_users` (default `pm`; admin/super_admin always). |
| N2 | Client-facing status labels: `open` → **Received**; `in_progress`, `ready_for_qa`, `testing_completed`, `ready_to_merge`, `post_live_qa` → **In progress**; `for_client_approval` → **Ready for your review**; `closed` → **Done**. |
| N3 | Reopen: allowed on any Done request, needs a short reason (saved as a client comment); status goes back to `open`; the PM/assignees are notified. |
| N4 | Emails to clients: one email per staff "Reply to client" and per client-facing status change (Received → In progress → Ready for your review → Done), sent to every active client user of that customer, with a link to the request. No email for internal notes or for status moves inside "In progress". |
| N5 | Request types: **Support request**, **Development request**, **Change request** (stored as `tickets.request_type`; shown on staff pages as a small pill). |
| N6 | Severity of a Helpdesk request: `Minor` by default; client may tick "This is urgent" → `Major`. PM adjusts after triage. |
| N7 | Client users of a **test** customer (`customers.is_test`) are created with `profiles.is_test_user = true`, so test-data RLS (task 476) keeps working. **Found in PR 1:** 181's `*_test_user_all` policies (and `asTestRole()` / `getSettingsViewer()` in the app) give a Test User full access to *all* test data, so a test client could have read and changed every test customer's projects, tasks and tickets. Closed by migration 259's restrictive `<table>_client_scope` policies and by `getSettingsViewer()` never treating a `client` as a Test User (see Implementation Notes). |

## Requirements

### R1 — Client users (staff side)
- [ ] Customer page (`/customers/[customerId]`) gets a **Helpdesk users** section: list (name, email, added by/at, last sign-in, status), **Add user** (email + full name), **Resend invite**, **Remove access**.
- [ ] Adding creates an auth user (or reuses one that has no staff role), sets `profiles.role = 'client'`, `profiles.customer_id = <customer_id>`, and sends a Helpdesk invite email (set-password link, landing on `/helpdesk`). Several users per customer; a user belongs to exactly one customer.
- [ ] Refuse an email that belongs to a staff user (any `hub_users` row or a non-client profile) with a clear message.
- [ ] Remove access: bans the auth user, signs out all sessions, keeps the profile and their past comments (shown as "Former contact" name). Re-adding the same email restores them.
- [ ] Client users never get a `hub_users` row (they must not appear in User Management, assignee pickers, staff directory, digests).
- [ ] Gated by `helpdesk.manage_client_users` (catalog + seed + `can()` on the route and the section).

### R2 — Access boundary
- [ ] `(hub)/layout.tsx`: a `client` session is redirected to `/helpdesk`. `/helpdesk` redirects any non-client session to `/dashboard`.
- [ ] Login lands client users on `/helpdesk` (respecting a `returnTo` under `/helpdesk` only). See R2b for the separate sign-in pages.
- [ ] Every Helpdesk read goes through the **session client + RLS**; no `adminClient` reads. Writes go through narrow SECURITY DEFINER RPCs that re-check the caller.
- [ ] A client sees only `client_visible` tickets on projects of **their** customer (`projects.customer_id = get_my_customer_id()`, project not deleted), only `visibility = 'client'` comments, and only attachments of those tickets/comments.
- [ ] Client API routes return 404 (not 403) for a request outside their customer, so ids can't be probed.

### R2b — Separate Helpdesk sign-in (D5)
- [ ] Pages (no session needed, Helpdesk branding, no Hub wording or links to Hub pages):
  - `/helpdesk/login` — email + password, "Forgot password?" link.
  - `/helpdesk/verify` — the 6-digit email code for a new device (same OTP as staff: `otp_codes`, lockout, resend).
  - `/helpdesk/forgot-password` — request a reset code, enter it, set a new password.
  - `/helpdesk/set-password` — where the invite email lands; also used when `force_password_change` is set.
- [ ] Reuse the existing server logic, don't fork it: `postLoginGate`, `verifyOtpCode`, `confirmPasswordChange`, `requestPasswordReset`, `verifyPasswordResetOtp` (`src/app/(auth)/actions.ts`) take an optional `surface: 'hub' | 'helpdesk'` (default `hub`, so staff behaviour is unchanged) that only picks the redirect targets (`/helpdesk/verify`, `/helpdesk/set-password`, `/helpdesk`, `/helpdesk/login`). Shared form pieces are extracted only where a page would otherwise copy them (keep page-scoped UI in the page files).
- [ ] Role check after a successful password sign-in, before any OTP is sent:
  - `/helpdesk/login` + **staff** account → sign out that session (local scope), message: "This sign-in is for WebriQ clients. Team members, please use the Hub sign-in." No OTP email is sent.
  - `/auth/login` + **client** account → sign out (local), redirect to `/helpdesk/login` with the message "Please sign in to WebriQ Helpdesk here."
  - A client account with no `customer_id`, or removed (`helpdesk_users.removed_at` set / banned) → generic "We couldn't sign you in" (same wording as a wrong password where possible, so it doesn't reveal which emails are clients).
- [ ] `src/proxy.ts`:
  - `/helpdesk/login`, `/helpdesk/verify`, `/helpdesk/forgot-password`, `/helpdesk/set-password` are reachable signed out (exact paths, not a `/helpdesk/` prefix — every other `/helpdesk/*` path stays gated).
  - Unauthenticated `/helpdesk/*` → `/helpdesk/login?returnTo=…` (not `/auth/login`).
  - `mfa_pending` / `change_password_required` cookies on a `/helpdesk/*` path → `/helpdesk/verify` / `/helpdesk/set-password` (Hub paths keep `/auth/*`).
  - Signed-in GET `/helpdesk/login` → `/helpdesk` (mirrors the `/auth/login` → `/dashboard` rule; GET only, so the sign-in Server Action isn't hijacked — task 269).
- [ ] Sign out from the Helpdesk (`signOut` with `surface: 'helpdesk'`) returns to `/helpdesk/login`. `returnTo` accepts only same-origin paths starting with `/helpdesk/` (no `//`).
- [ ] The invite email and the "Resend invite" button link to `/helpdesk/set-password`; Supabase Auth redirect allow-list includes it.
- [ ] Rate limiting/lockout: same per-account OTP lockout as staff; login errors never reveal whether an email exists.

### R3 — Helpdesk pages (`/helpdesk`)
- [ ] **Requests list** (`/helpdesk`): tabs **Open** (Received + In progress), **Ready for your review**, **Done**, **All**; search by title/number; filter by tag and by project (when > 1); 25 per page, server-side; columns: number, title, project, type, status pill, last update. Empty state with "New request".
- [ ] **New request** (`/helpdesk/new`): type, project (D3), title, details (plain text with line breaks), "This is urgent", tags (pick existing or create), files, links (up to 10, `http/https` only, optional label). Submit creates the request, then uploads files; the user lands on the request page.
- [ ] **Request page** (`/helpdesk/requests/[id]`, UUID routing): title, number, status pill, project, type, tags (add/remove), details, files, links, activity feed merging client-visible comments + client-facing status changes (from `status_events` when migration 217 is present, otherwise just the current status), reply box (text + files + links), **Reopen** on Done requests (N3).
- [ ] Header: WebriQ Helpdesk name, customer name, user menu (sign out). No Hub sidebar.
- [ ] No "ticket" word in any Helpdesk UI text, email or error message (checked by the check script).
- [ ] Light theme only for v1; responsive down to 360 px; follows CLAUDE.md UI conventions (hover, focus rings, loading states, empty states, lucide icons, `aria-label` on icon buttons).

### R4 — Tags
- [ ] `helpdesk_tags` per customer (name unique per customer, case-insensitive, trimmed, 1–40 chars, max 100 per customer). Clients and staff can create; staff can rename/delete in the customer page section.
- [ ] Tickets ↔ tags via `ticket_tags`. Tags show on staff ticket detail and list rows (read-only pill), and staff can add/remove the customer's tags on the ticket detail.

### R5 — Files and links
- [ ] Clients upload PDF, Word (`doc/docx`), images (`jpg/jpeg/png/gif/webp`) and videos (`mp4/mov/webm`, whatever `attachment-types.ts` already allows) — a Helpdesk subset of the existing attachment config, same 200 MB / 10-file limits, magic-byte verification.
- [ ] Browser-direct signed-URL upload (sign → PUT to Storage → register), never through a Route Handler body (CLAUDE.md uploads rule). Files land in the existing `project-assets` bucket and `attachments` table (`entity_type` `ticket` / `ticket_comment`), so staff see them in the existing Attachments tab with "by <client name>".
- [ ] Downloads through a short-lived signed URL route that checks the client may see that attachment.
- [ ] Links stored in `ticket_links` (ticket- or comment-level), shown on the staff ticket detail too.

### R6 — Staff side of a Helpdesk ticket
- [ ] Ticket detail (`[classification]` + `legacy` `_ticket-detail.tsx`): **Shown in Helpdesk** toggle (needs `tickets.edit`), "From Helpdesk" pill + request type when it came from there, tags, links.
- [ ] Comment composer: when the ticket is `client_visible`, a **Reply to client / Internal note** switch (default Internal note, D1). Client-visible and client-authored comments get a pill ("Visible to client" / "From client").
- [ ] Create-ticket modal + `POST /api/v2/projects/[projectId]/tickets`: `client_visible` defaults on for pm/admin/super_admin and for inbox filing (`source_inbox_id`), off for developer; the modal shows the checkbox only when the project's customer has Helpdesk users (or always — implementer's call, keep simple).
- [ ] Staff notifications (in-app + push, via `createNotification`): new Helpdesk request → project owner + PMs on the project; client comment or reopen → ticket assignees + creator + project owner. Test projects go through `filterRecipientsForProject()`.

### R7 — Client emails (N4)
- [ ] Sent with the existing `mailer.ts` transporter; plain branded template "WebriQ Helpdesk"; never says "ticket"; includes request title, number, short excerpt (no internal data), link to `/helpdesk/requests/[id]`.
- [ ] Sent after the response (non-blocking, `after()` from `next/server`), failures logged, never fail the staff action.
- [ ] Recipients: active client users of the ticket's customer; test customers only email Test Users (N7 makes this automatic).

### R7b — UI/UX review enhancements (D6–D12)
- [ ] **D6 review actions:** on a `for_client_approval` request, the request page shows a panel "Ready for your review" with **Looks good** (orange, the screen's one CTA in this state) and **Request changes** (ghost → required note). RPC `helpdesk_review(p_ticket_id, p_outcome 'approved'|'changes', p_note)`: role client, own customer, `client_visible`, current status must be `for_client_approval` (else `invalid_state`, UI: "This request was already updated — refresh to see the latest."); sets status (`ready_to_merge` / `in_progress`), inserts a client comment ("Approved." / "Changes requested: <note>"), stamps `tickets.client_review` (`approved|changes`) + `client_review_at`. Staff ticket detail shows the stamp; the acceptance-outcome prompt (523) uses it as the suggested outcome only.
- [ ] **D7 sent by:** list column + request meta use `created_by` (client profile → "Chris U."), `origin = 'inbox'` → "By email", staff → "Added by WebriQ". **Mine / Everyone** segmented switch (navy selection) persists in the URL (`?mine=1`).
- [ ] **D8 markers:** new `helpdesk_reads (user_id, ticket_id, seen_at, pk(user_id, ticket_id))` written when a client opens a request (RPC `helpdesk_mark_seen`, upsert, own rows only). New column `tickets.client_activity_at` set by a trigger on client-visible comment insert by staff and on a client-facing status change of a `client_visible` ticket. Unread = `client_activity_at > coalesce(seen_at, created_at)` and the last activity wasn't by this user. Computed in the list query (left join, no N+1). Never-opened requests filed by WebriQ count as new.
- [ ] **D9 drafts:** see D9; the restore banner offers **Restore draft** / **Discard**; "Draft saved" quiet text next to the footer buttons.
- [ ] **D10 contact:** loader `helpdesk_my_contacts()` (SECURITY DEFINER, same revoke/grant rule) returns `project_id, full_name → "First L.", work email` for owners of the caller's customer's projects only. No other staff data reaches clients.
- [ ] **D11 email setting:** `/helpdesk/account` page (name, email read-only, Email updates switch, Sign out); `helpdesk_users.email_updates` read by `notify.ts` before every client update email.
- [ ] **D12:** the Received helper line becomes "We have your request. We usually reply within 1 business day."

### R8 — Performance / best practice
- [ ] RLS uses the initplan pattern (`(select get_my_role())`, `(select …)` helper arrays) like migration 187.
- [ ] One SECURITY DEFINER helper `my_helpdesk_project_ids()` (stable, `uuid[]`) — `revoke all … from public, anon; grant execute … to authenticated, service_role;` (task 564 rule).
- [ ] Indexes: `tickets (project_id, client_visible, updated_at desc) where client_visible`, `ticket_comments (ticket_id, created_at) where visibility = 'client'`, `ticket_tags (tag_id)`, `helpdesk_tags (customer_id)`, `ticket_links (ticket_id)`.
- [ ] Helpdesk pages are Server Components; only the composer, tag picker, uploader and reopen button are Client Components. List uses `count: 'estimated'`-free exact count on the filtered set (small per customer) with `.range()`.
- [ ] Data loads per page in parallel (`Promise.all`), no N+1 (tags and last-activity fetched in one query per page).
- [ ] Graceful degrade: migration 259 not applied → `/helpdesk` shows "The Helpdesk isn't switched on yet" and staff pages hide the new controls (wrap new-column access, retry on `42703`/`PGRST204`/`42883`).

## UI/UX Spec (decided 2026-12-17: written spec + clickable mockup)

Mockup: see "Mockup" at the end of this section. The mockup is the visual reference; this section is the rulebook. Where they disagree, this section wins and the mockup gets fixed.

### U1 — Direction: DESIGN.md v2.0, tuned for clients
The Helpdesk uses the **DESIGN.md v2.0** tokens (navy/blue/orange, `bg #F4F6FB`, surfaces, `line`, Inter / Space Grotesk / JetBrains Mono, pill buttons, 1px border + `sh-sm`), so it reads as WebriQ. It is **not** an ops console: clients visit a few times a month, read on phones, and are not trained. So, compared with Hub pages:

| Hub (staff) | Helpdesk (clients) |
|---|---|
| Body 13px, dense tables | Body **14px** (`text-sm`), line-height 1.6; table rows ≥ 52px; generous spacing (section gap 24px) |
| Sidebar navy chrome | **No sidebar.** White top bar (64px): WebriQ mark + "Helpdesk" wordmark (Space Grotesk 600), customer name, user menu |
| Internal vocabulary (severity, assignees, display IDs) | Plain words only (glossary U6). Request number shown as `#0042` (mono), derived from `display_id`'s trailing number |
| Many actions per row | One obvious next step per screen |

Rules kept exactly: the One-CTA rule (orange = **New request** on the list, **Send request** on the form, **Send reply** on the request page), navy = selection (tabs, filter pills), blue = links/secondary actions, chips are read-only, no left-border stripes, no gradients, skeletons instead of spinners, 160ms colour transitions, `prefers-reduced-motion` respected. Phase hues are **not used** in the Helpdesk.
Max content width 960px, centred; page padding 24px (16px under 640px).

### U2 — Status chips (client statuses, N2)
Chip pattern from DESIGN.md (dot + label, 11px/600, `rounded-full` pill per CLAUDE.md pill convention). Text label always present (never colour alone).

| Client status | Chip | Helper line shown on the request page |
|---|---|---|
| Received | `line-soft` bg, `muted` text, grey dot | "We have your request. We usually reply within 1 business day." (D12) |
| In progress | `blue-50` bg, `navy-700` text, blue dot | "Our team is working on this." |
| Ready for your review | `warn-bg` bg, `warn` text, amber dot | "Please take a look and reply, or tell us it's good to go." |
| Done | `ok-bg` bg, `ok` text, green check icon | "This request is complete. Reopen it if something still needs work." |

### U3 — Screens

**Top bar (all signed-in pages):** left: logo mark + "WebriQ Helpdesk"; centre-left (≥768px): customer name in `muted`; right: user menu button (initials avatar → name, email, Sign out). Under 640px the customer name moves into the menu.

**Requests list `/helpdesk`**
- Header row: page title "Requests" (Space Grotesk 22px) + one line "Everything you've asked us for, and where it stands." + orange **New request** button (right; full-width under 640px, under the title).
- Tabs (navy-selected pills with mono counts): **Open** · **Ready for your review** · **Done** · **All**. Default **Open**, unless something is Ready for your review — then that tab is pre-selected and shows an amber count.
- Filter bar: search box ("Search by title or number"), Tag filter (dropdown with checkboxes), Project filter (only when the customer has > 1 project). Active filters shown as removable pills + "Clear filters".
- ≥768px: table — `#`, Request (title + up to 3 tag pills under it), Project, Type, Status chip, Updated (relative, mono date on hover/`title`). Whole row is a link (an `<a>` wrapping cells, keyboard-focusable), `blue-50` hover.
- <768px: card list — title, status chip top-right, then `#0042 · Project · Updated 2d ago`, tags.
- Pagination: "Showing 1–25 of 63" + Previous/Next (server-side, keeps filters in the URL).
- Empty states:
  - First visit, no requests: illustration-free panel with an inbox icon, "No requests yet. When you need something from us — a fix, a change or something new — send it here and track it to done." + **New request** (that panel's button is the only CTA, the header button hides).
  - Tab empty: "Nothing is waiting for your review." / "No open requests right now." (no CTA).
  - Filters match nothing: "No requests match these filters." + "Clear filters" link.
- Loading: 6 skeleton rows/cards in place.

**New request `/helpdesk/new`**
- Back link "← Requests". Title "New request". One column, max 680px, single card.
- Fields in order:
  1. **What do you need?** — three selectable cards (radio group, navy border when selected): *Support* "Something isn't working as expected", *Development* "Something new to build", *Change* "Update something that already exists". Required.
  2. **Which website or product?** — select of active projects; hidden when there is one (shown as read-only text "For: UFP website").
  3. **Title** — "A short summary", max 120 chars, counter at 100+.
  4. **Details** — textarea (min 6 rows, auto-grow), placeholder "What should we do? Include pages, steps to see the problem, and what you expect."
  5. **This is urgent** — checkbox with hint "Use this when something is broken on a live site."
  6. **Tags** — combobox: type to filter the customer's tags; "Create tag 'xyz'" row at the bottom when no exact match; selected tags as removable pills. Hint: "Tags help you find related requests later. New tags are saved for your team."
  7. **Files** — drop zone ("Drop files here or browse · PDF, Word, images, videos · up to 200 MB each, 10 files") + file list rows (icon by type, name, size, remove).
  8. **Links** — "Add a link" button → row with URL + optional label; validates on blur ("Enter a full link starting with https://").
- Footer: ghost **Cancel** + orange **Send request** (disabled until type + title + details valid; shows "Sending…").
- Sending flow: create the request → then upload files with per-file progress bars in a "Sending your request" panel → redirect to the request page with toast "Request sent". If a file fails: the request still exists; land on the request page with an inline warning "1 file didn't upload — add it again below." (never lose the typed request).
- Leaving with unsaved input: browser `beforeunload` prompt only if something was typed.
- Validation: inline, under each field, on blur and on submit; focus moves to the first invalid field.

**Request page `/helpdesk/requests/[id]`**
- Back link "← Requests". Header: mono `#0042`, title (Space Grotesk 22px), status chip; meta line: Type · Project · "Sent by Chris U. on Dec 17" · Updated. Under it the status helper line (U2).
- ≥1024px two columns: main (left, 2/3) + side panel (right, 1/3). Under 1024px the side panel moves above the activity, collapsed into a "Details" disclosure.
- Main:
  - **Details** card: original description (line breaks kept, links auto-linked, no HTML), files and links from the original request.
  - **Activity** feed (oldest first): client comments (right-aligned? **no** — all left-aligned, distinguished by an avatar + "You" / name and a light `blue-50` card for WebriQ replies with a small WebriQ mark), status changes as quiet single lines ("Status changed to In progress · Dec 18"), file/link attachments shown inside their comment.
  - **Reply box** (sticky to the bottom of the feed, not the viewport): textarea "Add more details or reply to our team", attach files, add link, orange **Send reply**. On Done requests the reply box is replaced by the reopen panel (below).
- Side panel: Status, Type, Project, Tags (editable inline: same combobox as the form, saves on change with a quiet "Saved"), Files (all files on the request, newest first, download links).
- **Reopen** (Done only): panel "Need more work on this?" + ghost **Reopen request** → expands an inline form: required "What still needs to be done?" textarea + **Reopen request** (orange in this state, as it's the screen's one CTA) + Cancel. After success: chip flips to Received, toast "Request reopened".
- Not found / no access: same page as a missing request: "We couldn't find this request." + link back.

**Sign-in pages (`(helpdesk-auth)`)**
- Centred card (max 400px) on `bg`, WebriQ mark + "WebriQ Helpdesk" above; footer line "Need access? Ask your WebriQ project manager." No Hub links.
- Login: Email, Password (show/hide toggle), "Forgot password?" link, blue **Sign in** (not orange — DESIGN.md: blue = submit; there is no orange CTA on auth pages).
- Verify: "Check your email" + 6 separate digit inputs (paste fills all, auto-advance, `inputmode="numeric"`, `autocomplete="one-time-code"`) + "Resend code" (30s cooldown, mono countdown).
- Forgot password: email → code → new password (two-field, strength hint: 10+ chars) in one page, step indicator "Step 2 of 3".
- Set password (invite): "Welcome to WebriQ Helpdesk, Chris" + new password + confirm.
- Messages: the D5/R2b texts; errors in `late` colour under the field or above the form, never as toasts.

**Staff: Customer › Helpdesk users section** (Hub styling, existing page conventions)
- Panel "Helpdesk users" with hint "People at <customer> who can sign in to WebriQ Helpdesk." Table: Name, Email, Added (by + date), Last sign-in, Status chip (Invited / Active / Removed), row ⋯ menu (Resend invite, Remove access / Restore).
- **Add user** (blue, panel header) → inline row form: Email, Full name, **Send invite**; errors inline (AC12 text: "This email belongs to a WebriQ team member.").
- Tags sub-panel: list of the customer's Helpdesk tags with usage counts, rename inline, delete with confirm ("Removes the tag from N requests").
- Empty: "No Helpdesk users yet. Add the people at <customer> who send us requests." + Add user.

**Staff: ticket detail additions**
- Header: "From Helpdesk" neutral chip + request-type chip; "Shown in Helpdesk" switch (label + switch, with `title` "Client users of <customer> can see this ticket").
- Comment composer: segmented control above the textarea — **Internal note** (default, grey) | **Reply to client** (blue). When "Reply to client" is on: the composer border turns blue and a line reads "Visible to <customer> in the Helpdesk and emailed to N people." The submit button label follows: "Add note" / "Send to client".
- Comments: "From client" (blue-50 chip) and "Visible to client" (neutral chip with eye icon) markers.

### U3b — Fixes from the mockup review (2026-12-17)
- **List columns** (≥768px): `#`, Request (title + tags; a blue dot + "New" before the title when unread, D8), Website, **Sent by** (D7), Status, Updated. Type moves under the title as small text to keep the row readable. **Mine / Everyone** switch sits left of the search box.
- **Tabs:** `role="tablist"` + one `role="tabpanel"` (`aria-labelledby` the selected tab) around the list; a tab's count shows unread in blue when > 0. Tab buttons ≥ 44px tall on phones.
- **Phone cards:** status chip goes **under** the title (with `#`, Sent by, Updated), never beside it; unread dot before the title.
- **Request page:** the status is announced once (only the header chip has `aria-live="polite"`; the side-panel copy is plain). Ready-for-your-review state shows the review panel (D6) above the activity, and the reply box stays available below. Comments show their files/links as chips. Side panel adds **Your WebriQ contact** (D10) and **Sent by**.
- **Account menu:** name, email, "Your WebriQ contacts" (D10), **Email updates** → `/helpdesk/account` (D11), Sign out.
- **New request:** restore-draft banner (D9) at the top of the card; "Draft saved" next to the buttons; **Send request** disabled until type + title + details are filled (a short line says what's missing); a rejected file shows inline under the drop zone ("Setup.exe isn't a supported file type." / "Tour.mov is over 200 MB."); single-project customers see "For: UFP website".
- **Staff "Shown in Helpdesk":** a real switch button with its own visible text, not nested in a `<label>`; client review stamp chip ("Client approved · Dec 18") next to it.
- **Create-ticket modal (staff):** "Show in Helpdesk" checkbox with hint "UFP International's Helpdesk users will see this ticket."
- No mockup scaffolding links in production pages.

### U4 — Emails (client)
- Plain, single-column HTML (600px), white card on `#F4F6FB`, WebriQ mark + "Helpdesk" header, one blue button **View request**, footer "You're receiving this because you're a Helpdesk user for <customer>."
- Subjects: `New reply on #0042: <title>` · `#0042 is now In progress` · `#0042 is ready for your review` · `#0042 is done` · Invite: `You're invited to WebriQ Helpdesk`.
- Body shows the reply text (first 600 chars, plain text) or the status helper line (U2). Never staff internal data, never the word "ticket".
- Ready-for-your-review email has the button **Review request**; footer adds "Turn off update emails" → `/helpdesk/account` (D11).

### U5 — Accessibility & mobile
- WCAG AA; all colours above are DESIGN.md pairs that already meet 4.5:1.
- Every control reachable by keyboard; visible 2px blue focus ring; tabs use `role="tablist"`; radio cards are a real radio group; combobox follows the ARIA combobox pattern; upload drop zone is also a button.
- Status changes and "Saved" use a polite `aria-live` region.
- Touch targets ≥ 44px on mobile; the reply box and form footer buttons are full-width under 640px.
- Works as part of the existing PWA (no separate manifest in v1).

### U6 — Copy glossary (client-facing)
| Use | Never |
|---|---|
| request, your request | ticket, issue, case, bug |
| Support / Development / Change request | severity, priority, Minor/Major |
| our team, WebriQ | developer names beyond "First L." on replies, assignee |
| Received, In progress, Ready for your review, Done | open, QA, merge, post-live, closed |
| Reopen request | reopen ticket |
Sentence case, no exclamation marks, errors state the problem and the fix (DESIGN.md §7).

### Mockup
Clickable mockup (not production code, private to Brandon until shared): https://claude.ai/artifact/DjjxYfi6gBSHTDxS1v8a7k — nine artboards (revised 2026-12-17 after the UI/UX review; amber "Mockup" bars switch states and are not part of the product):
- **Sign in** — sign in, staff refusal, 6-digit code with live resend countdown, forgot password (3 steps), invite set-password (with a too-short password error), locked.
- **Requests list** — unread "New" markers + blue tab counts (D8), Sent by column (D7), Mine / Everyone, search, working Tags filter with active pills + Clear filters, filtered-empty state, first-visit welcome, loading skeleton, account menu with contacts (D10) and Email updates link (D11).
- **Account and email updates** — Email updates switch with saved confirmation (D11), contacts, change password, sign out.
- **New request** — restore-draft banner (D9), "Draft saved", Send disabled until type/title/details are filled (says what's missing), tag combobox with "Create tag", rejected-file errors, link error, one-website variant, upload progress and a failed-upload variant.
- **Request page** — four states (Received with reply-time line D12, In progress, Ready for your review, Done). Review panel: Looks good / Request changes with required note (D6); reply with attached file; toasts; tag add with "Saved"; contact + Sent by in the side panel; reopen with reason.
- **Requests list — phone** — chip under the title, unread dots, 44px tabs ("For review" label), Mine / Everyone.
- **Request — phone** — review actions full-width, collapsible "Details, files and contact", reply bar.
- **Staff** — Helpdesk users (invite, staff-email error, empty state, working ⋯ menus: resend/cancel invite, password reset, remove/restore), tag rename/delete, ticket header with "From Helpdesk · Mike O.", "Client approved" stamp and a proper "Shown in Helpdesk" switch, Internal note / Reply to client composer, create-ticket "Show in Helpdesk" checkbox, list-row Helpdesk marker.
- **Client emails** — invite, new reply, ready for review (with "Turn off update emails" footer).
Names in the mockup other than the customer are placeholders.

## Out of Scope / Must-Not-Change

- No tasks, programme, phases, time logs, assignees, internal notes, staff names beyond the comment author's first name + last initial, or other customers' data in the Helpdesk.
- The password-gated public view `(public)/tickets/[ticketId]` (Desk inbox threads) stays as is.
- Desk Inbox (`inbox`, `inbox_messages`) is not changed; email → inbox → "File a ticket" stays the path for the Helpdesk mailbox (only the `client_visible` default is added at filing).
- StackShift direct support flow and its webhooks are not changed.
- Staff login, OTP, forgot-password and forced-password-change behaviour stays exactly as it is (the `surface` param defaults to `hub`).
- No client self-signup, no SSO, no subdomain (D4), no dark mode, no realtime in the Helpdesk (refresh on action/navigation is enough for v1).
- No client editing/deleting of their own comments or requests in v1 (they can add a follow-up).
- No changes to the staff ticket status vocabulary.
- No malware scanning (task 373 covers that across uploads).
- Never run git commands.

## Proposed File Changes

| File | Action | Purpose |
|---|---|---|
| `supabase/migrations/259_helpdesk_client_gateway.sql` | Create | Columns, tables, helper, RLS, RPCs, indexes, backfill, `handle_new_hub_user` client skip, permission seed (written, not applied) |
| `src/types/database.ts` | Modify | New columns/tables |
| `src/lib/permissions/catalog.ts` | Modify | `helpdesk.manage_client_users` |
| `src/lib/helpdesk/status.ts` | Create | Pure status → client label/tab map (N2) |
| `src/lib/helpdesk/links.ts` | Create | Pure link validation/normalization |
| `src/lib/helpdesk/tags.ts` | Create | Pure tag-name normalization |
| `src/lib/helpdesk/session.ts` | Create | `requireHelpdeskClient()` — claims + profile (role client, customer_id) or redirect/401 |
| `src/lib/helpdesk/queries.ts` | Create | Session-client loaders: request list (filters, pagination), request detail, activity feed, customer projects, tags |
| `src/lib/helpdesk/notify.ts` | Create | Staff notifications + client emails |
| `src/lib/email/mailer.ts` | Modify | `sendHelpdeskInviteEmail`, `sendHelpdeskUpdateEmail` |
| `src/config/attachment-types.ts` | Modify | `HELPDESK_ALLOWED_EXTENSIONS` subset |
| `src/app/(helpdesk)/layout.tsx` | Create | Helpdesk shell + client gate (route group, path `/helpdesk/*`) — signed-in pages only |
| `src/app/(helpdesk-auth)/layout.tsx` + `helpdesk/login/page.tsx`, `helpdesk/verify/page.tsx`, `helpdesk/forgot-password/page.tsx`, `helpdesk/set-password/page.tsx` | Create | Separate Helpdesk sign-in flow (R2b); minimal branded layout, no session gate. Separate route group so the signed-in shell's gate doesn't wrap them |
| `src/app/(auth)/actions.ts` | Modify | `surface` param on the login/OTP/password actions + role check per surface (R2b) |
| `src/app/(auth)/auth/login/page.tsx` | Modify | Show the "sign in to WebriQ Helpdesk here" redirect for client accounts |
| `src/proxy.ts` | Modify | Public Helpdesk auth paths, `/helpdesk/*` → `/helpdesk/login`, Helpdesk gate-cookie targets (R2b) |
| `src/app/(helpdesk)/helpdesk/page.tsx` (+ `_requests-list.tsx`, `loading.tsx`) | Create | Requests list |
| `src/app/(helpdesk)/helpdesk/new/page.tsx` (+ `_new-request-form.tsx`) | Create | New request |
| `src/app/(helpdesk)/helpdesk/requests/[requestId]/page.tsx` (+ `_activity.tsx`, `_reply-box.tsx`, `_reopen-button.tsx`, `_tag-picker.tsx`) | Create | Request page |
| `src/app/(helpdesk)/helpdesk/_components/*` | Create | Header + account menu (contacts, Email updates link, Sign out), status pill, file uploader (wraps `put-signed-url.ts`), link fields |
| `src/app/(helpdesk)/helpdesk/requests/[requestId]/_review-panel.tsx` | Create | D6 Looks good / Request changes |
| `src/app/(helpdesk)/helpdesk/new/_use-draft.ts` | Create | D9 localStorage draft hook |
| `src/app/(helpdesk)/helpdesk/account/page.tsx` (+ `_email-switch.tsx`) | Create | D11 account page |
| `src/app/api/helpdesk/requests/[requestId]/review/route.ts`, `.../seen/route.ts`, `src/app/api/helpdesk/account/route.ts` | Create | D6, D8, D11 RPC calls |
| `src/lib/helpdesk/constants.ts` | Create | `HELPDESK_REPLY_EXPECTATION` (D12), draft expiry, limits |
| `src/app/api/helpdesk/requests/route.ts` | Create | POST create (RPC) |
| `src/app/api/helpdesk/requests/[requestId]/comments/route.ts` | Create | POST reply (RPC) |
| `src/app/api/helpdesk/requests/[requestId]/reopen/route.ts` | Create | POST reopen (RPC) |
| `src/app/api/helpdesk/requests/[requestId]/tags/route.ts` | Create | PUT tag set |
| `src/app/api/helpdesk/tags/route.ts` | Create | GET/POST customer tags |
| `src/app/api/helpdesk/requests/[requestId]/attachments/sign/route.ts`, `.../attachments/route.ts`, `.../attachments/[attachmentId]/file-url/route.ts` | Create | Upload sign/register, download |
| `src/app/api/customers/[customerId]/helpdesk-users/route.ts` (+ `[userId]/route.ts`, `[userId]/invite/route.ts`) | Create | List/add, remove/restore, resend invite (staff) |
| `src/app/api/customers/[customerId]/helpdesk-tags/[tagId]/route.ts` | Create | Staff rename/delete tag |
| `src/app/(hub)/customers/[customerId]/_helpdesk-users-section.tsx` (+ `client.tsx`) | Create/Modify | Staff UI for R1/R4 |
| `src/app/(hub)/layout.tsx` | Modify | Redirect `client` → `/helpdesk` |
| `src/app/(hub)/projects/_shared/_comment-composer.tsx` | Modify | Reply to client / Internal note switch |
| `src/app/(hub)/projects/[classification]/[projectId]/tickets/[ticketId]/_ticket-detail.tsx`, `.../legacy/.../_ticket-detail.tsx` | Modify | Helpdesk toggle, pills, tags, links, comment pills |
| `src/app/(hub)/projects/_shared/_create-ticket-modal.tsx`, `src/app/api/v2/projects/[projectId]/tickets/route.ts` | Modify | `client_visible` default/checkbox |
| `src/app/api/v2/projects/[projectId]/tickets/[ticketId]/comments/route.ts` | Modify | Accept `visibility`; trigger client email on `client` |
| `src/app/api/v2/tickets/[ticketId]/route.ts` (status PATCH path) | Modify | Client email on client-facing status change; `client_visible` toggle |
| `src/app/(hub)/projects/_shared/_ticket-list-view.tsx` | Modify | Tag pills + Helpdesk marker (read-only) |
| `_docs/task/666-helpdesk.check.ts` | Create | Pure checks + "no 'ticket' wording" scan |
| `_docs/context/helpdesk.md` + CLAUDE.md Feature Reference row | Create/Modify | Rules for future work (document stage) |

## Code Context

### Data model today
- Migration 147 renamed `issues` → **`tickets`** (filed, project-scoped work items) and `tickets` → **`inbox`** (Desk email threads). `tickets` has **no `customer_id`**: derive via `projects.customer_id` (text `WRQ-CLIENT-XXXX`). `tickets.source_inbox_id` marks email-filed tickets. Display id `<proj>-TKT####` (`display_id`), UUID `id` is the routing key.
- `ticket_comments (id, ticket_id, author_id, author_name, author_email, body, external_id, created_at, updated_at, source_meta)` — **no visibility column** today (D1 adds it).
- `attachments (entity_type, entity_id, storage_path, filename, size, uploaded_by, …)`, bucket `project-assets` (`src/lib/uploads/attachment-storage.ts:17`), limits in `src/config/attachment-types.ts:122-124` (200 MB, 10 files).
- `profiles.role` includes `client`; `profiles.customer_id` (single) already exists; `get_my_customer_id()` exists (migration 026) — use it, never inline.
- Ticket statuses: `src/lib/tickets/status-filter.ts` (`open, in_progress, ready_for_qa, testing_completed, for_client_approval, ready_to_merge, post_live_qa, closed`).
- `status_events` (migration 217, task 511) logs ticket status changes — may not be applied; degrade.

### Current tickets RLS (migration 187 rewrite) — clients have none
```sql
tickets_staff_read:   (select get_my_role()) in ('admin','super_admin','pm','developer')
tickets_pm_write:     (select get_my_role()) in ('admin','super_admin','pm')
tickets_test_hidden:  restrictive — project_id is null or (select get_my_is_test_user()) or project_id <> all((select my_test_project_ids())::uuid[])
```
New client policies are **additional permissive SELECT** policies `to authenticated`; the restrictive test policy still applies (N7).

### ⚠️ `hub_users` trigger fires for every auth user
`supabase/migrations/008_fix_hub_users_trigger.sql` → `on_auth_user_created` / `on_auth_user_updated` call `handle_new_hub_user()` (last redefined in `045_fix_triggers_first_last_name.sql`; grep for any later redefinition first). Creating a client auth user would insert a `hub_users` row → the client shows up in staff User Management. Migration 259 must redefine `handle_new_hub_user()` (copy the **latest** body verbatim) with an early `return new` when `new.raw_app_meta_data->>'account_type' = 'client'` (app metadata, which users can't edit), and the add-user route sets `app_metadata: { account_type: 'client' }` in `admin.createUser`. Also `isHubUserActive()` (`src/lib/users/status.ts`) treats "no row" as active — fine for clients; client removal uses a ban instead.

### Staff invite to copy from
`src/app/api/admin/hub-users/invite/route.ts` — `adminClient.auth.admin.createUser` + recovery link via `sendHubInviteEmail` (`src/lib/email/mailer.ts:38`). Helpdesk version: no department, role fixed to `client`, upsert `profiles (role='client', customer_id, full_name, is_test_user per N7)`, `redirectTo` `/auth/change-password?next=/helpdesk` (check how the staff invite link lands and mirror it).

### Login gate
`postLoginGate()` in `src/app/(auth)/actions.ts:46` (OTP device check applies to clients too — keep it). Exported actions to give a `surface` param: `signOut` (:17, today redirects to `/auth/login`), `postLoginGate` (:46, returns `/auth/verify` / `/auth/change-password` / dashboard), `confirmPasswordChange` (:149), `verifyOtpCode` (:168), `requestPasswordReset` (:219), `verifyPasswordResetOtp` (:250). Do the per-surface role check at the top of `postLoginGate`, **before** the OTP insert/email, so a staff member on the Helpdesk page never gets a code.

### Proxy today (`src/proxy.ts:62-102`)
```ts
const nonHubPrefixes = ["/auth/", "/api/", "/callback", "/onboarding", "/onboard/", "/tickets/", "/.well-known/"];
const isHubRoute = pathname !== "/" && pathname !== "/offline" && !nonHubPrefixes.some((p) => pathname.startsWith(p));
if (request.method === "GET" && pathname === "/auth/login" && isAuthenticated) → redirect /dashboard
if (isHubRoute && !isAuthenticated && !isServerAction) → redirect /auth/login?returnTo=…
if (isHubRoute && !isServerAction) { change_password_required → /auth/change-password; mfa_pending → /auth/verify }
```
Add an exact-match set `HELPDESK_PUBLIC_PATHS` (the four R2b pages) excluded from the gate, and pick `/helpdesk/*` targets for the unauthenticated redirect and both gate cookies when `pathname.startsWith("/helpdesk")`. Keep the GET-only rule for the signed-in login redirect.

### Hub layout
`src/app/(hub)/layout.tsx:29-38` already loads `profile.role`; add `if (userRole === 'client') redirect('/helpdesk')` right after.

### Notifications / test data
`createNotification(profileId, payload, opts)` (`src/lib/notifications/index.ts:33`); `filterRecipientsForProject(userIds, projectId)` (`src/lib/test-data.ts:149`) for any staff notification about a project.

### Migration 259 sketch
```sql
alter table tickets add column if not exists client_visible boolean not null default false,
  add column if not exists request_type text check (request_type in ('support','development','change')),
  add column if not exists origin text check (origin in ('hub','helpdesk','inbox')) ;
alter table ticket_comments add column if not exists visibility text not null default 'internal'
  check (visibility in ('internal','client'));
create table helpdesk_tags (id uuid pk default gen_random_uuid(), customer_id text not null references customers(customer_id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40), created_by uuid references auth.users(id), created_at timestamptz default now());
create unique index helpdesk_tags_customer_name_uq on helpdesk_tags (customer_id, lower(btrim(name)));
create table ticket_tags (ticket_id uuid references tickets(id) on delete cascade, tag_id uuid references helpdesk_tags(id) on delete cascade, primary key (ticket_id, tag_id));
create table ticket_links (id uuid pk, ticket_id uuid not null references tickets(id) on delete cascade, comment_id uuid references ticket_comments(id) on delete cascade,
  url text not null check (url ~* '^https?://'), label text, created_by uuid, created_at timestamptz default now());
create table helpdesk_users (user_id uuid pk references auth.users(id) on delete cascade, customer_id text not null references customers(customer_id),
  added_by uuid, added_at timestamptz default now(), removed_at timestamptz, removed_by uuid);   -- audit + listing; RLS: staff read, client none

create function my_helpdesk_project_ids() returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(p.id), '{}') from projects p
  where get_my_role() = 'client' and p.customer_id = get_my_customer_id() and p.status <> 'deleted' $$;
revoke all on function my_helpdesk_project_ids() from public, anon;
grant execute on function my_helpdesk_project_ids() to authenticated, service_role;

create policy tickets_client_read on tickets for select to authenticated
  using ((select get_my_role()) = 'client' and client_visible and project_id = any ((select my_helpdesk_project_ids())));
-- ticket_comments_client_read: visibility='client' and ticket_id in client-visible tickets
-- attachments_client_read, ticket_tags/ticket_links client read, helpdesk_tags client read (own customer), projects_client_read (id/name only via a view or the RPC)
-- RPCs (SECURITY DEFINER, same revoke/grant): helpdesk_create_request(...) returns uuid, helpdesk_add_comment(...), helpdesk_reopen(p_ticket_id, p_reason), helpdesk_set_tags(p_ticket_id, p_tag_ids uuid[]), helpdesk_create_tag(p_name) returns uuid
-- each: role = 'client', ticket/project belongs to get_my_customer_id(), client_visible, inputs length-checked; reopen only from 'closed'.
-- Backfill (D2): update tickets set client_visible = true, origin = 'inbox' where status <> 'closed' and source_inbox_id is not null;
--               … or created_by in (pm/admin/super_admin profiles) and status <> 'closed'.
-- D6–D11 additions:
--   alter table tickets add column if not exists client_review text check (client_review in ('approved','changes')),
--     add column if not exists client_review_at timestamptz, add column if not exists client_activity_at timestamptz;
--   create index on tickets (project_id, client_activity_at desc) where client_visible;
--   create table helpdesk_reads (user_id uuid references auth.users(id) on delete cascade, ticket_id uuid references tickets(id) on delete cascade,
--     seen_at timestamptz not null default now(), primary key (user_id, ticket_id));   -- RLS: own rows only (select/insert/update)
--   alter table helpdesk_users add column email_updates boolean not null default true;  -- client may update own row's email_updates via RPC only
--   trigger tickets_client_activity: on ticket_comments insert (visibility='client', author not a client) and on tickets status change
--     that changes the client label (N2) while client_visible → set tickets.client_activity_at = now()
--   RPCs: helpdesk_review(...), helpdesk_mark_seen(p_ticket_id), helpdesk_set_email_updates(p_on boolean), helpdesk_my_contacts()
-- Seed role_permissions for helpdesk.manage_client_users (pm = all), like migration 200's seed.
-- handle_new_hub_user(): skip account_type = 'client' (see above).
```
Check that clients can already read `projects` names for the project picker (RLS on `projects` SELECT, migration 201 left SELECT unchanged — verify; if no client branch exists, expose names through the RPC/loader `helpdesk_my_projects()` instead of widening `projects` RLS).

## Implementation Steps

Suggested as three PRs (one task doc):

**PR 1 — Data + access (no client UI yet)**
1. Re-check main for migration/task numbers (memory: task IDs collide) — rename 259/666 if taken.
2. Write migration 259 (sketch above). Read the latest `handle_new_hub_user()` body and any existing client policies on `projects`, `attachments`, storage before writing. PGlite/throwaway-Postgres check of the RLS matrix (client of customer A vs B, test customer, staff roles unchanged).
3. Update `database.ts`, catalog key + `can()` use.
4. Staff Helpdesk users API + customer page section (R1) and tags admin (R4 staff half).
5. Hub layout redirect (R2). `/helpdesk` placeholder page with the gate.
5b. Separate sign-in (R2b): `surface` param on the auth actions (staff default unchanged), the four `(helpdesk-auth)` pages, proxy changes, invite link → `/helpdesk/set-password`. Re-test the staff login, OTP, forgot-password and forced-change flows after the change (they must behave exactly as before).

**PR 2 — Helpdesk pages**
6. Pure libs (`status.ts`, `links.ts`, `tags.ts`) + check script.
7. `(helpdesk)` layout, list, new request, request page, client API routes (RPC calls via session client), uploads (sign/register/file-url, Helpdesk type subset), tags, links, reopen.
8. Degrade path when migration 259 is missing.

**PR 3 — Staff side + notifications**
9. Ticket detail toggle/pills/tags/links; composer Reply to client / Internal note; create modal + POST default; status PATCH and comments POST trigger client emails; list-row pills.
10. Staff notifications (new request, client comment, reopen) with `filterRecipientsForProject()`; client emails via `after()`.
11. `_docs/context/helpdesk.md` + CLAUDE.md Feature Reference row (document stage).

## Acceptance Criteria

- [ ] AC1 PM adds `chris@…` to UFP → invite email arrives → link opens `/helpdesk/set-password` → Chris sets a password, signs in at `/helpdesk/login`, passes the code check on `/helpdesk/verify` and lands on `/helpdesk` showing UFP's requests — without ever seeing an `/auth/*` page. Days later `mike@…` is added to UFP and sees the same requests.
- [ ] AC2 Chris opening `/dashboard`, `/desk/inbox`, `/projects/…` or any `/api/v2/*` staff route is redirected to `/helpdesk` / gets 401/403/404; a staff user opening `/helpdesk` goes to `/dashboard`.
- [ ] AC3 Chris never sees: another customer's request (direct URL → 404), a ticket without the Helpdesk flag, internal notes, attachments of internal notes, tasks.
- [ ] AC4 Chris sends a Development request with 2 tags (one new), a PDF, a 50 MB video and a link → a ticket appears on the chosen project's Tickets tab, flagged, "From Helpdesk", with files ("by Chris …"), tags and link; the project owner/PMs get a notification. The new tag is offered next time and to Mike.
- [ ] AC5 Staff "Reply to client" comment → visible in the Helpdesk + email to Chris and Mike; "Internal note" → not visible, no email.
- [ ] AC6 Status `open` → `in_progress` → Chris sees **In progress** and gets one email; `in_progress` → `ready_for_qa` → no email; `closed` → **Done** + email.
- [ ] AC7 Chris replies with a file and a link → staff see a "From client" comment; assignees notified.
- [ ] AC8 Chris reopens a Done request with a reason → status `open`, reason shown as his comment, staff notified; Reopen hidden on non-Done requests and rejected by the RPC.
- [ ] AC9 A ticket filed from a Desk email for UFP and one created manually by a PM on a UFP project appear in the Helpdesk; one created by a developer does not until a PM ticks "Shown in Helpdesk".
- [ ] AC10 Removing Mike's access signs him out and blocks login; his past comments still show. Re-adding restores him.
- [ ] AC11 Client user never appears in User Management, assignee pickers or staff directory (no `hub_users` row).
- [ ] AC12 Adding an email that belongs to a staff user is refused.
- [ ] AC13 No "ticket" text anywhere in the Helpdesk UI or client emails (check script passes).
- [ ] AC14 Test customer: its client users are Test Users and see its test-project requests; no non-Test User is emailed or notified about them.
- [ ] AC15 Without migration 259, `/helpdesk` shows the "not switched on yet" state, staff pages load with the new controls hidden, `tsc` passes.
- [ ] AC17 A staff member signing in at `/helpdesk/login` is refused with the "team members, use the Hub sign-in" message, ends up signed out, and gets no code email. Chris signing in at `/auth/login` is sent to `/helpdesk/login`.
- [ ] AC18 Signed out, opening `/helpdesk/requests/<id>` goes to `/helpdesk/login?returnTo=…` and returns there after sign-in; `returnTo=/dashboard` or `//evil.com` is ignored (lands on `/helpdesk`). Signing out of the Helpdesk returns to `/helpdesk/login`.
- [ ] AC19 Chris uses "Forgot password?" on the Helpdesk and stays on `/helpdesk/*` pages throughout. Staff login, OTP, forgot-password and forced password change still work as before (regression).
- [ ] AC20 A removed client (Mike after AC10) gets the generic "We couldn't sign you in" — the same wording as an unknown email.
- [ ] AC21 (D6) On a Ready-for-your-review request Chris clicks **Looks good** → status `ready_to_merge`, "Approved." comment, PM notified, staff ticket shows "Client approved"; the acceptance outcome is still recordable by the project owner PM. **Request changes** without a note is blocked; with a note → `in_progress` + comment. Both buttons on a request that staff already moved show the "already updated" message and change nothing.
- [ ] AC22 (D7) Mike sees Chris's requests with "Sent by Chris U."; email-filed ones show "By email"; **Mine** shows only Mike's.
- [ ] AC23 (D8) A staff "Reply to client" marks the row New for Chris and Mike; Chris opening it clears it for Chris only; an internal note or a QA-only status move marks nothing.
- [ ] AC24 (D9) Typing a new request, refreshing, and returning offers **Restore draft**; sending clears it.
- [ ] AC25 (D10) The request page shows the project owner as "Your WebriQ contact" with a mailto link; a project with no owner shows nothing; no other staff names/emails are returned to the client (check the network response).
- [ ] AC26 (D11) Turning Email updates off stops reply/status emails for that user only; invites and sign-in codes still arrive.
- [ ] AC27 (D12) Received requests show the reply-time line.
- [ ] AC16 Helpdesk list with 500 requests for one customer loads in < 1 s server time (one list query + one tags query per page).

## Verification

```bash
npx tsc --noEmit
npx tsx _docs/task/666-helpdesk.check.ts      # status map, link/tag normalization, no-"ticket" scan of src/app/(helpdesk) + helpdesk email templates
# Migration 259 on a throwaway Postgres (PGlite pattern from 509a checks): RLS matrix per role, client A vs B, test customer, RPC rejections
pnpm build   # with --webpack
```
Browser acceptance (AC1–AC14) with a test customer and two test client mailboxes; a staff PM session in a second browser profile. Curl probes for AC2/AC3 (client cookie against staff routes and another customer's request id).

## Compatibility Touchpoints

- **Migration 259 written, not applied** — code must degrade (AC15). Apply before Helpdesk users are invited.
- **Supabase Auth redirect URLs:** the invite link's `/helpdesk/set-password` landing must be allowed (same site URL, likely already covered by a wildcard — check).
- **Auth flow shared with staff:** the `surface` change touches `(auth)/actions.ts` and `proxy.ts`, used by every staff sign-in — regression check AC19 is mandatory before merge.
- **`_docs/mcp-tools.md`:** no MCP tool changes (filed-ticket MCP tools keep returning all comments to staff; consider exposing `visibility` later).
- **Exports (task 665):** tickets export unchanged; optional later column for "Shown in Helpdesk".
- **Team Performance:** reopen writes a normal status change, so `status_events` / first-pass logic (tasks 511/523) see it like a staff reopen.
- **Docs:** new `_docs/context/helpdesk.md`, CLAUDE.md Feature Reference row, user guide for PMs ("Adding Helpdesk users").

## Implementation Notes

### PR 1 — data + access + separate sign-in (2026-12-17)

Scope agreed at the start of `/implement 666`: PR 1 only, then stop for review. PR 2 (Helpdesk pages) and PR 3 (staff ticket side, notifications, client emails) are not started.

### What Changed
- **Migration 259** (`supabase/migrations/259_helpdesk_client_gateway.sql`, WRITTEN, NOT APPLIED): all columns, tables, helpers, client read policies, client RPCs, triggers, backfill and seed from the sketch — written in full now because PR 2 only calls the RPCs. Plus, beyond the sketch:
  - **Restrictive `<table>_client_scope` policies** on `tickets`, `ticket_comments`, `customers`, `customer_products`, `projects`, `tasks`, `task_comments`, `project_phases`, `project_deliverables`, `project_members`, `phase_members`, `customer_assets`, `customer_asset_folders`. A no-op for every non-client role; for a client they allow exactly the Helpdesk read set and never a direct write. Needed because of N7 (below).
  - `helpdesk_my_customer_id()` — a client counts only with role `client`, a customer, **and** an active `helpdesk_users` row, so removed clients and staff still waiting for a role (also role `client`) see nothing.
  - `helpdesk_rls_applied()` marker (the Helpdesk shows "not switched on yet" until it answers).
  - `tickets.origin` filled by a BEFORE INSERT trigger when the writer leaves it null (`inbox` when `source_inbox_id` is set, else `hub`), so PR 3's create paths don't have to remember it.
  - `tickets_z_helpdesk_activity` is named with a `z` so it fires **after** `tickets_guard_update` (216); otherwise an assignee-only developer's status change would be refused as an edit of `client_activity_at`.
  - `helpdesk_users.email` + `joined_at` (Invited → Active, and the Helpdesk forgot-password lookup: clients have no `hub_users` row).
  - Test Users manage a **test** customer's Helpdesk users/tags (they act as pm on test data, 181 D4).
- **N7 security gap closed in the app too:** `getSettingsViewer()` answers `isTestUser = false` for a `client`, and `asTestRole()` never promotes a client. Without this, a test client could have used ~40 role-gated staff API routes as `pm` on test data.
- **Helpdesk client marker = `app_metadata.account_type = 'client'`** (set by the add-user route, in the JWT, not user-editable), not `profiles.role`. Staff who sign in via Zoho before an admin assigns a role also have role `client` and must keep today's pending flow.
- **Separate sign-in (R2b):** `postLoginGate`, `verifyOtpCode`, `requestPasswordReset`, `verifyPasswordResetOtp`, `registerFromInvite` take `surface: "hub" | "helpdesk"` (default `hub` → staff flows unchanged). The account-type check runs first, before any code is sent. New `signOutHelpdesk()`. Pages `(helpdesk-auth)/helpdesk/{login,verify,forgot-password,set-password}`. OTP / reset / lockout emails are Helpdesk-branded on that surface.
- **Proxy:** the four sign-in pages are public (exact paths); signed-out `/helpdesk/*` → `/helpdesk/login?returnTo=…`; gate cookies on `/helpdesk/*` → Helpdesk verify / set-password; a client opening any Hub page (GET) → `/helpdesk`; signed-in client on `/auth/login` or `/helpdesk/login` → `/helpdesk`. `(hub)/layout.tsx` repeats the client redirect; `(helpdesk)/layout.tsx` sends staff to `/dashboard`.
- **Staff:** customer page › **Helpdesk users** (add + invite, resend / send password link, remove with confirm, restore; tags rename / delete with usage counts), gated by the new `helpdesk.manage_client_users` key (catalog + seed in 259). Routes re-check it.
- **Placeholder** `/helpdesk` (signed-in shell with customer name + Sign out) so the boundary and sign-in can be tested end to end.

### Files Changed
- `supabase/migrations/259_helpdesk_client_gateway.sql` — new (see above)
- `src/types/database.ts` — 259 columns (optional until applied), 5 tables, 11 RPCs
- `src/lib/permissions/catalog.ts` — `helpdesk.manage_client_users`
- `src/lib/test-data.ts` — clients never act as Test Users (N7 gap)
- `src/lib/users/deactivate.ts` — export `BAN_FOREVER`
- `src/lib/email/mailer.ts` — `brand` on OTP / reset / locked emails; `sendHelpdeskInviteEmail`
- `src/lib/auth/otp-lockout.ts` — `registerOtpFailure(…, brand)`
- `src/lib/helpdesk/paths.ts`, `copy.ts`, `tags.ts`, `client-users.ts`, `staff-guard.ts` — new
- `src/app/(auth)/actions.ts` — `surface`, `signOutHelpdesk`
- `src/proxy.ts` — Helpdesk gate rules
- `src/app/(hub)/layout.tsx` — client → `/helpdesk`
- `src/app/(helpdesk-auth)/layout.tsx` + `helpdesk/{login,verify,forgot-password,set-password}/page.tsx` + `helpdesk/_components/helpdesk-auth-shell.tsx` — new
- `src/app/(helpdesk)/layout.tsx`, `src/app/(helpdesk)/helpdesk/page.tsx` — new (placeholder list)
- `src/components/helpdesk/helpdesk-logo.tsx` — new: the Hub's WebriQ logo + "Helpdesk" wordmark (shared by both groups)
- `src/app/globals.css` — `helpdesk-*` colour tokens (DESIGN.md values, instead of arbitrary hex classes)
- `src/app/api/customers/[customerId]/helpdesk-users/route.ts`, `[userId]/route.ts`, `[userId]/invite/route.ts`, `helpdesk-tags/route.ts`, `helpdesk-tags/[tagId]/route.ts` — new
- `src/app/(hub)/customers/[customerId]/_helpdesk-users-tab.tsx` — new; `client.tsx` — nav entry + section
- `_docs/task/666-helpdesk.check.ts`, `_docs/task/666-helpdesk-rls.sql-check.sql` — new checks

### Deviations From Plan
- **Tickets RLS baseline:** the plan quoted 187; the live write policies are 216's (`my_permission`). New client policies sit next to them; nothing of 216 changes.
- **Attachment entity types** are `issue` (ticket) and `comment` (ticket comment), not `ticket` / `ticket_comment`; the client attachment policy uses the real values. PR 2's upload routes must register with these.
- **N7** kept, but with the restrictive policies + app guard above (the plan didn't anticipate 181's `*_test_user_all`).
- **`verifyOtpCode` / `confirmPasswordChange`** needed no redirect change (the pages pick the next page); `verifyOtpCode` only got `surface` for the lockout email branding. **`signOut`** got a sibling `signOutHelpdesk()` instead of a parameter (it is called with no arguments from the sidebar and header).
- **Invite link** is built from the recovery `hashed_token` (like the staff invite), so no Supabase Auth redirect allow-list entry is needed for `/helpdesk/set-password`.
- **Staff Helpdesk section** uses inline row buttons with an inline confirm instead of the mockup's ⋯ menu (simpler, keyboard-accessible).
- `src/app/(auth)/auth/login/page.tsx` unchanged: the gate already returns `/helpdesk/login?from=hub` for a client and the page follows it.
- `src/lib/helpdesk/status.ts`, `links.ts`, `session.ts`, `queries.ts`, `notify.ts`, `constants.ts` belong to PR 2/3; the SQL N2 mapping (`helpdesk_client_label`) is in 259 and is checked against the plan's N2 table by the check script.

### Verification Run
- `psql -f _docs/task/666-helpdesk-rls.sql-check.sql` on a throwaway Postgres 17 cluster — PASS (backfill, client A vs B, hidden / internal / deleted-project rows, attachments, test client limited to their own test customer, removed client and pending-role staff see nothing, every RPC rule and error code, direct client writes refused, `hub_users` skip, guard-trigger ordering, Test User manager scope). Mutation probe: dropping `tickets_client_scope` lets the test client see another test customer's request — so the policy is what closes the gap. Migration re-applied a second time — PASS (idempotent).
- `npx tsx _docs/task/666-helpdesk.check.ts` — PASS (returnTo hardening incl. `..` / encoded / `//`, account marker, exact public paths, tag rule = SQL, every SECURITY DEFINER revokes public/anon, no "ticket" in 9 client-facing files or the invite email)
- `npx tsx _docs/task/508-configurable-role-permissions.check.ts` + 509a/b/c/d/e + 629 checks — PASS
- `npx tsc --noEmit` (8 GB heap; the default 2 GB runs out of memory on this repo) — PASS
- `pnpm build` (`--webpack`, includes `pnpm type-check`) — PASS; `/helpdesk` (dynamic), the four sign-in pages and the five staff API routes are in the route list
- Browser acceptance (AC1, AC2, AC10–AC12, AC17–AC20) — SKIPPED: needs migration 259 applied to a Supabase project and real mailboxes. Must include the staff sign-in regression (AC19) before merge.

## Quality Gate Notes

### Result
PASS (PR 1 scope; one defect fixed during the gate)

### Standards Review
- **Fixed — staff RLS didn't follow the configurable permission.** `helpdesk_users_staff_read` and `helpdesk_tags_staff_write` hard-coded `admin / super_admin / pm`, while the routes check `helpdesk.manage_client_users` through `can()` (task 508). An admin granting it to another role in Settings would have given that role an empty list ("No Helpdesk users yet") and 404s on tag edits; revoking it from pm would have left the DB allowing it. Both policies now use `my_permission('helpdesk.manage_client_users') = 'all'` (plus the Test User clause), like 201. Migration 196 is now a hard precondition, and the seed is unconditional because the policies depend on it. SQL check gained three cases: an ungranted developer sees 0, a granted developer sees 3, a pm with the permission revoked sees 0. Re-run: PASS, re-apply PASS. `666-helpdesk.check.ts`: PASS.
- Accepted: `(adminClient as any).rpc("force_logout_user")` in `removeHelpdeskUser` mirrors `deactivateUser()` (the RPC is missing from generated types); same eslint-disable and comment.
- Accepted: if `removeHelpdeskUser`'s final `removed_at` write fails after the ban, the user is banned but still listed as active. The route returns an error and a retry is idempotent. The ban runs first on purpose, so a removal fails closed.
- Accepted: `signOutHelpdesk()` repeats the three lines of `signOut()` instead of taking a parameter, because `signOut` is bound with no arguments in forms across the Hub.
- Profile role read through `adminClient` in `requireHelpdeskManager` matches the other `/api/customers/*` routes (role lookup, then RLS-scoped session reads).
- No dead code, debug logging or secrets. Error paths log with a tag and return generic messages. Client-facing copy has no "ticket" (checked).

### Deviations
- Minor — inline row buttons + inline confirm instead of the mockup's ⋯ menu on the staff section.
- Minor — attachment `entity_type` is `issue` / `comment` (real values); PR 2 must use these.
- Minor — `helpdesk_users.email` / `joined_at` added (needed for the Helpdesk password reset and the Invited → Active status).
- Medium (visible to the user, risk acceptable) — the N7 test-data hole needed restrictive `<table>_client_scope` policies on 13 tables and a `getSettingsViewer()` / `asTestRole()` change. These touch shared RLS, but they're no-ops for every non-client role, and the SQL check proves both the isolation and that staff are unaffected.
- Medium — migration 259 already contains PR 2's RPCs and triggers (the plan has one migration for the whole task); they're inert until PR 2 calls them.
- Follow-up for PR 3 (not a PR 1 defect): `ticket_tags_staff_write` / `ticket_links_staff_write` are still role-based. PR 3 should align them with the ticket edit tier (509e) when the staff ticket side is built.

### Required Fixes
- None outstanding.
