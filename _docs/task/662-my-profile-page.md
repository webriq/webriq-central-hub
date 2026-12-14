# 662 — "My profile" page: name + photo, private contact details, push on this device, per-type push mutes

**Type:** feature · **Priority:** MEDIUM · **Migration:** `241_profile_details_and_notification_prefs.sql` (written, not applied) · **Date:** 2026-12-10
**Recommended Tier:** deep (new private-data table + RLS, a change inside `createNotification` that every notification passes through)
**Status:** Planned — awaiting review

## Overview

Users can't change anything about themselves today:
- `profiles` RLS lets only admins write (`profiles_admin_write`, `supabase/migrations/048_super_admin_rls.sql:16`). Name and photo come from the Zoho user import or an admin.
- `profiles` has no phone, birthdate, address or second email.
- Push is asked once by `PushPermissionPrompt` (`src/components/hub/push-permission-prompt.tsx`, mounted in `v2-hub-shell.tsx:99`). It only prompts when `Notification.permission === "default"`. After that there's no way to see, re-enable or turn off push from the Hub.
- Every notification type always pushes (`createNotification`, `src/lib/notifications/index.ts:16`).

This task adds a `/profile` page reachable from the sidebar user block, where a user can:
1. edit their **display name** and **photo**,
2. fill in **private contact details**: mobile phone, secondary/contact email, birthdate, address,
3. see and change **push on this device**,
4. **mute push per notification type** (the in-app bell still gets everything).

## Decisions

| # | Decision | Status |
|---|---|---|
| D1 | Page scope: push on this device, per-type push mutes, name + photo, phone, **birthdate, address, secondary email** (asked 2026-12-10). | RESOLVED |
| D2 | **Who can see the private details** (phone, secondary email, birthdate, address)? Default: **the user + HR managers (`super_admin`, `admin`, `hr`)** only. **Not** PMs or other staff. | **NON-BLOCKING** (default stated) |
| D3 | **Phone number use.** It's stored for contact only. No SMS is sent (no SMS provider exists). Sending SMS alerts would be its own task and needs a provider choice + budget. | **NON-BLOCKING** (default: store only) |
| D4 | Are any details **required** (e.g. phone mandatory before 2027-01-01)? Default: all optional. | **NON-BLOCKING** |

Assumptions (small; reverse in one place):
- A-1 Mutes are **push only**: the in-app notification row is always written, so the bell is a complete record. Mutes never apply to security/account messages (none exist today).
- A-2 Changing the display name also updates `hr_employees.full_name` for the same `profile_id`, so leave notices and the calendar show the new name. (HR has no separate legal-name field; if HR needs one, that's a separate change.)
- A-3 Phone: stored as typed after trimming, validated loosely (`^\+?[0-9 ()-]{7,20}$`). Secondary email: zod `.email()`, **not verified** (no confirmation mail). It is never used for login or for sending.
- A-4 Avatar: PNG / JPEG / WebP, ≤ 2 MB, uploaded through a Route Handler (below the 4.5 MB Vercel cap, so the signed-URL pattern isn't needed). Stored in the existing public `user-avatars` bucket at `<profileId>/<timestamp>.<ext>`; the previous file is deleted.
- A-5 `client`-role users are not in the `(hub)` group for this purpose: `/profile` redirects clients to the dashboard (they have no staff record and no HR standing).

## Out of scope / must not change

- Role, department, status and test-user flag stay admin-only (`/api/v2/users/[userId]`). The new API must not accept them.
- No SMS, no Cliq DM preferences (task 460 adds Cliq DMs; a Cliq toggle can be added to this page then).
- No change to *what* creates notifications or who receives them; only whether push is sent.
- `PushPermissionPrompt` keeps its one-time auto prompt.
- No email change for the login account (Supabase auth email stays admin/HR-managed).

## Proposed file changes

| File | Change |
|---|---|
| `supabase/migrations/241_profile_details_and_notification_prefs.sql` (new) + `supabase/rollbacks/241_…_down.sql` | two tables + RLS (below) |
| `src/types/database.ts` | add both tables |
| `src/config/constants.ts` | `V2_ROUTES.PROFILE = "/profile"` |
| `src/app/(hub)/profile/page.tsx` + page-scoped `_profile-form.tsx`, `_avatar-field.tsx`, `_push-device.tsx`, `_notification-mutes.tsx` (new) | the page |
| `src/app/api/me/profile/route.ts` (new) | `GET` own profile + details, `PATCH { fullName?, mobilePhone?, secondaryEmail?, birthdate?, address? }` |
| `src/app/api/me/avatar/route.ts` (new) | `POST` multipart upload, `DELETE` remove |
| `src/app/api/me/notification-preferences/route.ts` (new) | `GET` mutes, `PUT { type, push: boolean }` |
| `src/lib/notifications/types.ts` (new) | catalog: `{ type, label, group }[]` of user-mutable notification types |
| `src/lib/notifications/index.ts` | `createNotification` skips push when the recipient muted that type |
| `src/lib/push/client.ts` (new) | `subscribePush()` / `unsubscribePush()` / `pushStatus()` extracted from `push-permission-prompt.tsx` |
| `src/components/hub/push-permission-prompt.tsx` | use `subscribePush()` (no behaviour change) |
| `src/app/(hub)/_components/v2-hub-sidebar.tsx` | the user block (avatar + name, `:592–613`) becomes a link to `/profile` |
| `src/app/(hub)/hr/people/` | managers get a read-only **"Contact details"** row action (modal) showing the private details (D2) |

## Data model (migration 241)

```sql
create table if not exists public.profile_private_details (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  mobile_phone text check (char_length(mobile_phone) <= 20),
  secondary_email text check (char_length(secondary_email) <= 254),
  birthdate date check (birthdate between '1900-01-01' and current_date),
  address text check (char_length(address) <= 500),
  updated_at timestamptz not null default now()
);
-- RLS: own row select/insert/update (auth.uid() = profile_id); HR managers select via get_my_role() in ('super_admin','admin','hr').
-- No delete policy (clearing = nulls). Policies `to authenticated`. No inline role logic (CLAUDE.md).

create table if not exists public.notification_preferences (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  event_type text not null,
  push_enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (profile_id, event_type)
);
-- RLS: own rows all (auth.uid() = profile_id). createNotification reads it with adminClient (recipient ≠ caller).
```

Note: `current_date` in a check constraint is not immutable. Use a trigger or validate in the API instead; implementation must pick one (API validation is enough).

## Code context

- `profiles` columns: `id, role, full_name, avatar_url, customer_id, department_id, is_test_user, …` (`src/types/database.ts:1061`). Own-row read policy `profiles_read_own` (048). Since users can't update `profiles`, `PATCH /api/me/profile` writes `full_name` / `avatar_url` with `adminClient` **for `auth.uid()` only**, with a zod schema that allows nothing else. This is a "write needing service access" (allowed by CLAUDE.md); private details go through the **session client** (RLS own-row).
- `user-avatars` bucket: public read, write only for admin/super_admin (`supabase/migrations/112_user_avatars_storage.sql:19`). The avatar route uploads with `adminClient`, path fixed to the caller's id. Pattern: `src/app/api/admin/zoho-import/users/route.ts:124–132` (upload + `getPublicUrl`).
- Push: `push_subscriptions (profile_id, endpoint, keys)`; `POST/DELETE /api/push/subscribe` (`src/app/api/push/subscribe/route.ts`, DELETE takes `{ endpoint }`). VAPID key `NEXT_PUBLIC_VAPID_PUBLIC_KEY`. `window`/`navigator` only inside effects/callbacks.
- `createNotification(profileId, payload, { push? })`: push is sent first, then the in-app row is inserted with `channels_sent`. The mute check goes in the `opts.push !== false` branch: one `adminClient` select on `notification_preferences` by `(profile_id, event_type)`; a read error ⇒ **push anyway** (fail open: a missed alert is worse than an unwanted one). 42P01 (table missing, 241 not applied) ⇒ push anyway (CLAUDE.md: degrade gracefully).
- Notification types: build the catalog from `grep -rn "createNotification(" src` (16 call sites today) plus the HR ones in `src/lib/hr/notify.ts`: `hr_whos_out`, `hr_leave_requested`, `hr_leave_decided`, `hr_team_leave`, `hr_holiday_reminder`, plus `task_comment`, `escalation`, `escalation_digest`, `programme_complete`, `programme_phase_complete`, `project_collaborator_added`, `project_owner_changed`, `stackshift_alert`, and **`hr_leave_work_at_risk`** (task 661). Types not in the catalog are never mutable.
- HR managers: `MANAGER_ROLES` (`src/lib/hr/roles.ts`). `/hr/people` row actions: copy the modal shape of `_opening-used-modal.tsx`.
- Styling: v2 theme via `isDark` + `cn()`, hand-rolled pills, `toast.*` only for transient confirmations, controlled `useState` forms with inline errors (CLAUDE.md UI conventions).

## Implementation steps

1. Migration 241 + rollback; regenerate/extend `src/types/database.ts`.
2. `src/lib/push/client.ts`: move the subscribe logic out of `push-permission-prompt.tsx`; add `pushStatus()` → `"unsupported" | "denied" | "off" | "on"` and `unsubscribePush()` (unsubscribe in the browser, then `DELETE /api/push/subscribe`). The prompt calls `subscribePush()`; its behaviour must not change.
3. `src/lib/notifications/types.ts` catalog; mute check in `createNotification`.
4. API routes (`/api/me/*`): session required (401), clients 403, zod validation, inline error messages.
5. `/profile` page sections:
   - **Profile**: avatar (upload / remove) + display name.
   - **Contact details** (private): mobile phone, contact email, birthdate (`DateField` from `hr/_components/date-field.tsx` pattern, or a native date input), address. Helper line: "Only you and HR admins can see these."
   - **Push on this device**: status line + Turn on / Turn off button; "Blocked in browser settings" text when `denied`.
   - **Notifications**: grouped list of catalog types with a push switch each ("Bell always shows these").
6. Sidebar user block → `<Link href={V2_ROUTES.PROFILE}>` with a visible focus ring; sign-out button stays separate.
7. `/hr/people`: "Contact details" action for managers, read-only, loads via the session client (RLS lets managers read).

## Acceptance criteria

| # | Check | Expected | When |
|---|---|---|---|
| AC1 | `npx tsc --noEmit` | 0 errors | pre-merge |
| AC2 | eslint on changed files | 0 errors | pre-merge |
| AC3 | As a developer: `/profile`, change name, save, reload | New name in sidebar + `/hr/calendar` entries (A-2) | pre-merge, browser |
| AC4 | `PATCH /api/me/profile` with `{ "role": "admin" }` or `{ "is_test_user": true }` | 400, nothing changed (`select role, is_test_user from profiles`) | pre-merge |
| AC5 | Upload a 1 MB PNG; then a 3 MB file; then a `.svg` | First saved and shown; second and third rejected with an inline error | pre-merge, browser |
| AC6 | Save phone, contact email, birthdate, address; reload | Values persist | pre-merge, browser |
| AC7 | As a PM (session client in the browser console or API): `select * from profile_private_details` | Only their own row (D2) | pre-merge |
| AC8 | As an HR admin: `/hr/people` → Contact details on that developer | Details shown | pre-merge, browser |
| AC9 | Invalid email / birthdate in the future / phone "abc" | Inline errors, no save | pre-merge, browser |
| AC10 | Mute "Out today"; trigger `POST /api/hr/whos-out-digest` with a test leave | Bell shows the notification; no push received; `notifications.channels_sent = {in_app}` for that user | pre-merge |
| AC11 | Un-muted user, same trigger | Push received, `channels_sent = {in_app,push}` (**no-regression**) | pre-merge |
| AC12 | Push section: Turn off → `push_subscriptions` row for this endpoint deleted; Turn on → row back | as stated | pre-merge, browser |
| AC13 | Fresh browser profile (permission "default") | One-time prompt still appears as before (**no-regression**) | pre-merge, browser |
| AC14 | Migration 241 not applied (local DB without it) | `/profile` loads with a setup message for the new sections; `createNotification` still pushes | pre-merge |
| AC15 | As a client-role user: `/profile` | Redirect to dashboard; `/api/me/profile` 403 | pre-merge |

## Verification

`npx tsc --noEmit`; eslint; browser steps above with a test developer, a test PM and an HR admin; SQL checks via the Supabase SQL editor as each role (or `set request.jwt.claims`).

## Coordination

- **661 (Planned)** — introduces notification type `hr_leave_work_at_risk`; add it to the catalog. No shared files.
- **460 (Planned)** — Cliq DMs. When 460 lands, a "Cliq messages" toggle can join this page; neither task blocks the other. 460 resolves recipients' email from `auth.users`; it must **not** use `secondary_email` (A-3).
- **659 (In Progress)** — `/hr/people` files (`_people-table.tsx`, modals) were changed by 659. **Land after 659.**
- `v2-hub-sidebar.tsx`, `src/lib/notifications/index.ts`, `push-permission-prompt.tsx`: no other Planned / In Progress doc edits them (checked with `grep -l` across `_docs/task/*.md`; hits were completed tasks only).

## Open Decisions

- D2 — NON-BLOCKING: visibility of private details = self + HR managers.
- D3 — NON-BLOCKING: phone stored for contact only, no SMS.
- D4 — NON-BLOCKING: all fields optional.

## Operator Steps

1. Apply `supabase/migrations/241_profile_details_and_notification_prefs.sql` (renumber if `main` has taken 241 by merge time; it doesn't depend on 661's migration 237).
2. Deployables: the Next.js app only. `src/lib/notifications/index.ts` is imported by app routes and crons, all inside the same app (`grep -rln "lib/notifications" src supabase` → `src/` only).
3. Privacy note for HR: birthdate and address are personal data. Tell staff what they're used for before asking them to fill them in.

## Implementation Notes

### What Changed
- New `/profile` page (Profile: photo + display name; Contact details, private; Push on this device; Push alerts by type), reachable from a "My profile" icon in the sidebar footer.
- `/api/me/profile` (GET/PATCH, strict zod: unknown keys such as `role`/`is_test_user` → 400), `/api/me/avatar` (POST ≤ 2 MB PNG/JPG/WebP, DELETE), `/api/me/notification-preferences` (GET/PUT, catalog types only). All: 401 signed out, 403 for `client` (A-5).
- `createNotification` skips **push only** when the recipient muted that type (A-1); fails open on any read error or no row.
- Browser push logic moved to `src/lib/push/client.ts`; the one-time prompt now calls `subscribePush()` (same behaviour: only when permission is `default`, silent on failure).
- `/hr/people`: managers get a read-only **Contact** row action (modal, session client, RLS decides).
- Name change also updates `hr_employees.full_name` (A-2); a failure there is logged, not returned.

### Files Changed
- `supabase/migrations/241_profile_details_and_notification_prefs.sql`, `supabase/rollbacks/241_…_down.sql` — `profile_private_details` + RLS (own select/insert/update; HR managers select via `get_my_role()`).
- `src/types/database.ts` — `profile_private_details`.
- `src/config/constants.ts` — `V2_ROUTES.PROFILE`.
- `src/lib/notifications/types.ts` (new) — catalog + `preferenceKeyFor()`.
- `src/lib/notifications/index.ts` — `pushMuted()` check.
- `src/lib/push/client.ts` (new), `src/components/hub/push-permission-prompt.tsx`.
- `src/app/api/me/_auth.ts`, `profile/route.ts`, `avatar/route.ts`, `notification-preferences/route.ts` (new).
- `src/app/(hub)/profile/page.tsx`, `_profile-form.tsx`, `_push-device.tsx`, `_notification-mutes.tsx` (new).
- `src/app/(hub)/_components/v2-hub-sidebar.tsx` — "My profile" link.
- `src/app/(hub)/hr/people/_contact-details-modal.tsx` (new), `_people-table.tsx` — Contact action.
- `_docs/task/662-notification-types.check.ts` (new).

### Deviations From Plan
- **Medium — reused the existing `notification_preferences` table.** It already exists (migration 025: `profile_id, event_type, in_app, push, email`, own-row RLS from 026) with 0 rows on tgjpky and no code using it. Creating a second table of the same name would have failed. 241 now creates only `profile_private_details`; mutes use the `push` column. Because the 025 default is `push = false`, the PUT always writes `push` explicitly, and "no row" means not muted.
- Minor — birthdate "not in the future" is checked in the API (the plan's note: `current_date` can't be in a check constraint); the column keeps `>= 1900-01-01`.
- Minor — sidebar: a separate "My profile" icon link next to Sign out instead of turning the avatar/name block into a link (that block uses inline-style hover handlers; less churn, same reach).
- Minor — no separate `_avatar-field.tsx`; the photo controls live in `_profile-form.tsx`.
- Minor — catalog (22 entries) from a fresh grep: mentions are `task_comment_mention` / `ticket_comment_mention` (plan said `task_comment`); added `plan_approved`, `plan_rejected`, `deliverable_complete`, `onboarding_complete`, `drive_share`, `stackshift_parity_signoff`, and the `programme_reminder_` prefix family.
- Minor — page uses the HR module's class vocabulary (`hr/_components/ui.ts`) and fixed light colours like `/settings`; no `isDark` prop (the `(hub)` pages around it don't take one).

### Verification Run
- `npx tsc --noEmit` — PASS (baseline 0 → now 0)
- `npx eslint` on changed files — PASS (0 errors; 1 existing warning: unused `Megaphone` import in the sidebar)
- `npx tsx _docs/task/662-notification-types.check.ts` — PASS
- Dev server, signed out: `GET/PUT /api/me/notification-preferences`, `GET /api/me/profile`, `POST /api/me/avatar` → 401; `/profile` → 307 to `/auth/login?returnTo=%2Fprofile` — PASS
- Migration 241 on tgjpky: not applied (`PGRST205` on `profile_private_details`) → the page shows its setup message for Contact details (AC14 path); mutes work already (table from 025).
- AC3–AC13, AC15 (browser / role checks): not run here; for the test stage.

### Attempts That Failed
- First wrote 241 with a new `notification_preferences (push_enabled …)` table: `tsc` flagged a duplicate identifier in `database.ts`, which exposed the 025 table. Switched to reusing it (above).

### Operator Steps
1. Apply `supabase/migrations/241_profile_details_and_notification_prefs.sql` (only `profile_private_details`). Renumber if `main` has taken 241 by merge time.
2. Deployables: the Next.js app only (`src/lib/notifications/index.ts` is imported only inside `src/`).
3. Privacy note for HR (unchanged from plan): tell staff what birthdate/address are used for before asking.

## Quality Gate Notes

### Result
PASS

### Standards Review
- Fixed during review: removed the unused `GET` handlers on `/api/me/profile` and `/api/me/notification-preferences` (the page reads on the server); the page now reuses `isMissingTable()` instead of its own copy; a failed mute save now reverts only that switch (the old revert restored a stale snapshot and could undo another switch's change). `tsc` 0, eslint 0 after the fixes.
- Trust boundaries: `/api/me/*` take the id from the session only, never the request; PATCH schema is `.strict()` (AC4); avatar path is always `<caller>/…`, type and size checked server-side; `adminClient` only for writes RLS forbids (profiles, `user-avatars`), per CLAUDE.md.
- RLS: no new SECURITY DEFINER helpers; policies use `get_my_role()` (returns text, so `'super_admin'` is a valid literal) and are `to authenticated`.
- `pushMuted()` adds one small indexed read (primary key) per notification for catalog types; fails open. Acceptable for current volumes.
- Avatar MIME type is the browser-declared one; the file is served from a public bucket with that image content type, so it can't run as a page. Accepted.
- Acceptance criteria: AC1, AC2 and the catalog check run; AC3–AC15 are browser/role/DB checks for the test stage, and each has a check that can fail. AC10/AC11 need a subscribed device to observe push (`channels_sent` is the observable fallback).

### Deviations
- Medium (accepted): reuse of the existing `notification_preferences` (025) instead of a new table; `push` written explicitly because its column default is false. Visible to the user in the implementation handoff.
- Minor: birthdate future-check in the API; sidebar icon link instead of a linked user block; no separate `_avatar-field.tsx`; catalog names corrected from a fresh grep; light-only HR class vocabulary.
- Minor: the two GET routes listed in the plan were dropped as unused.

### Required Fixes
- None.

### Fix during test (2026-12-10)
- `src/lib/push/client.ts`: `navigator.serviceWorker.ready` → `getRegistration()`. `ready` never resolves without a registered worker (dev has `next-pwa` disabled), which left the push section on "Checking…" forever. No worker now reads as "unsupported" (wording updated in `_push-device.tsx`). `tsc` 0, eslint 0 after the change.

### Migration renumbered (2026-12-10)
`main` took 237–239 (tasks 601, 603, 607), so this task's migration is now **241** (was 238). The SQL is unchanged. tgjpky already has it (applied under the old number) together with main's 238; production applies 241.
