# Test report — task 662 ("My profile" page)

**Date:** 2026-12-10 · **Env:** local dev (`pnpm dev`, localhost:3000) against the `.env` Supabase project (tgjpky) · **Session:** Danessa helpdesk (`a2a74a9d…`, super_admin, Test User) · **Migration 241:** not applied for the first pass; **applied by the user** before the second pass (AC6–AC9)

**Result: PASS (13 of 15 run and passed; AC12/AC13 deferred to a deploy; AC15 not run).** One bug was found and fixed during the test (push status hung). AC12/AC13 need a service worker (production build / deploy); AC15 needs a client-role session.

## Bug found and fixed in this stage

**Push section stuck on "Checking this browser…"**. `pushStatus()` awaited `navigator.serviceWorker.ready`, which never resolves when no worker is registered. In dev, `next-pwa` is disabled (`next.config.ts: disable: NODE_ENV === "development"`), so `getRegistrations()` was `[]` and the promise hung; the same would happen in production if registration failed. Fix (`src/lib/push/client.ts`): use `navigator.serviceWorker.getRegistration()` (resolves at once) and return `"unsupported"` with no registration; wording for that state changed to "Push alerts aren't available in this browser right now. Try reloading, or use another browser." After reload the section showed that text. The one-time prompt (`subscribePush`) now returns instead of hanging when there's no worker (it was silent either way).

## Results

| # | Check | Observed | Result |
|---|---|---|---|
| AC1 | `npx tsc --noEmit` | 0 errors (after the fix) | PASS |
| AC2 | eslint on changed files | 0 errors, 1 existing warning (unused `Megaphone` in the sidebar) | PASS |
| — | `npx tsx _docs/task/662-notification-types.check.ts` | all checks pass | PASS |
| AC3 | Name change from `/profile` (typed in the field, "Save name") | Sidebar name changed to "Danessa Helpdesk 662" after `router.refresh()`, no error. Repeated through `PATCH /api/me/profile`: `profiles.full_name` **and** `hr_employees.full_name` both "Danessa Helpdesk 662" (A-2). Reverted: both back to "Danessa helpdesk@webriq.us" | PASS |
| AC4 | `PATCH /api/me/profile` with `{role:"admin"}`, `{is_test_user:true}`, `{fullName:"X Y", role:"admin"}` | all `400 Unrecognized key`; afterwards `role super_admin`, `is_test_user true`, name unchanged | PASS |
| AC5 | Uploads from the page session: 3 MB `image/png`; an SVG; a real 512×512 PNG (17 KB, canvas) | `400 "That image is over 2 MB…"`; `400 "Use a PNG, JPG or WebP image."`; `200` → saved at `user-avatars/<id>/<ts>.png`, shown on `/profile` and in the sidebar `<img>` (hidden in screenshots by the Next.js dev badge, checked in the DOM). The previous `<id>.png` was deleted (public URL → 400). "Remove photo" button → initials shown, `avatar_url null`, folder empty | PASS (the 1 MB size is covered by the 17 KB file + the 3 MB rejection) |
| AC6 | Save contact details in the form, reload | Before 241: `503 "Contact details aren't set up yet (migration 241)."`. After 241: typed phone `+63 900 000 0662`, email `helpdesk.662test@example.com`, birthdate 1990-01-15, address; toast "Contact details saved"; after reload all four fields showed the saved values | PASS |
| AC7 | Unfiltered `select profile_id from profile_private_details` with each user's own session token (REST, publishable key, run in the page; only counts/ids returned) | Danessa (super_admin): 2 rows (own + Brandon's test row). **Brandon (developer): 1 row, his own**; direct read of Danessa's row → 0 rows; `PATCH` of Danessa's row → 200 with 0 rows changed (her address was unchanged afterwards); `POST` a row for another profile → 403 | PASS (non-manager tested with a developer; PMs fall under the same "not a manager" policy, not separately run) |
| AC8 | HR admin → `/hr/people` → Contact | Without 241: modal shows "Couldn't load contact details (is migration 241 applied?)." After 241, as Danessa (super_admin) on **Brandon's** row (test row inserted with the service key): Mobile phone +63 900 000 0001, Contact email —, Birthdate —, Address "662 TEST ROW…" | PASS |
| AC9 | Invalid input | API: phone "abc" → 400 "Enter a phone number like +63 917 123 4567."; email "not-an-email" → 400 "Enter a valid email address."; birthdate 2030-01-01 → 400 "Birthdate can't be in the future."; name "a" → 400 "Name needs at least 2 characters." In the form after 241: email "not-an-email" → the browser's own email check blocked the submit ("Please include an '@'…"); phone "abc" → inline alert "Enter a phone number like +63 917 123 4567."; table still had 0 rows after both | PASS |
| AC10 | Mute "Who's out today" with the page switch, then `createNotification(id, {type:"hr_whos_out"})` (script `_docs/task/662/out/notify.ts`, git-ignored) | row `notification_preferences {hr_whos_out, push:false, in_app:true}`; notification written with `channels_sent ["in_app"]` | PASS |
| AC11 | Switch back on, same call (**no-regression**) | row `push:true`; `channels_sent ["in_app","push"]` | PASS |
| — | Unknown type `PUT {type:"password_reset"}` | 400 | PASS |
| AC12 | Push Turn off / Turn on | No service worker in dev (PWA disabled), so the section correctly shows "not available" and no button | DEFERRED (production build or preview deploy: toggle, then check `push_subscriptions` for the endpoint) |
| AC13 | One-time prompt in a fresh browser profile (**no-regression**) | Same reason: needs the service worker | DEFERRED (preview/prod) |
| AC14 | `/profile` with 241 not applied | Page loads; Contact details shows "Contact details aren't set up yet (migration 241 is not applied)."; mutes work (table from 025); `createNotification` pushes (AC11) | PASS |
| AC15 | Client-role user | Signed-out calls → 401 on all `/api/me/*`, `/profile` → 307 to login. A client-role session wasn't available | NOT RUN (client session needed) |

## Cleanup (done)

- Both `profile_private_details` rows (Danessa's from the form, Brandon's test row) deleted; table empty. `notification_preferences` empty. The page-side RLS snippet (`_docs/task/662/out/`, git-ignored) deleted.

- 2 test notifications deleted; the `notification_preferences` row deleted (back to no rows).
- Photo restored: original `user-avatars/<id>.png` re-uploaded from a backup taken before the test (bytes identical, `cmp`), `avatar_url` set back to the original URL.
- Name restored in `profiles` and `hr_employees`.
- Not undoable: `profiles.updated_at` for this account changed; the unmuted test sent a real push to any device subscribed for the Danessa helpdesk Test User.
