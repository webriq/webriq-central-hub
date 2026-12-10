# Test report — task 660 (on-leave assign warning + "Out today" strip)

**Date:** 2026-12-10 (Manila, ~12:50–13:20) · **Env:** local dev (`pnpm dev`, localhost:3000) against the `.env` Supabase
project (tgjpky), signed in as **Danessa helpdesk@webriq.us** (Super Admin, Test User) · **Result:** PASS: 14 of 16 checks run and passed; 2 not covered (AC16 + inline row pickers, below). Re-run with a PM and a developer login (second session, same day)

## Test data (created and removed in these runs)

Inserted with the service key (REST), on the Test User's own employee record `93632299…` (profile `a2a74a9d…`), reason `TASK 660 TEST - delete`:
- `08a954f1-7f8a-49aa-aa56-ca20e3088035`: Paid time off, 2026-12-10, approved (temporarily `pending` for AC8)
- `ea53a846-c2ec-4a35-a245-81c83f466e14`: Paid time off, 2026-12-15 → 12-16, approved
- `4ccafb6a-85e8-4d7d-9de8-55958bf063d6`: Paid time off, 2026-12-10, approved (second session, for AC9/AC10)

Inserting directly in the DB bypasses the approve route, so no notifications were sent. **All three rows were deleted afterwards** (`remaining test rows: 0` after each session), and the `hr-out-strip-dismissed` localStorage key was cleared.
Assignment checks used the New Task modal on test project **ABC Test Company Website** (`46305B0C-PROJ-01`, `is_test`). The modal was cancelled each time, so no task was created or changed.

## Results

| # | Acceptance item | Steps | Observed | Result |
|---|---|---|---|---|
| AC1 | `npx tsc --noEmit` | run | exit 0 (baseline 0 errors → 0) | PASS |
| AC2 | eslint on changed files | run in implement | only the pre-existing `v2-hub-shell.tsx:68` error (task 512 code) | PASS (no new findings) |
| — | `npx tsx _docs/task/660-leave-window.check.ts` | run | "all checks pass" (6 asserts) | PASS |
| AC3 | Dialog on picking someone on leave today | New Task (due Dec 10 default) → Assignee → Danessa helpdesk | Dialog "Danessa helpdesk@webriq.us is on leave · Paid time off, 10-Dec-2026, Thu. Assign anyway, or cancel to pick someone else." Not assigned yet | PASS |
| AC4 | Assign anyway | click **Assign anyway** | Danessa selected (check mark, chip, field shows name). Modal form only: no PATCH, because nothing was submitted | PASS (modal path; row PATCH path not exercised, as the test project has no task rows) |
| AC5 | Cancel keeps popover open, nobody assigned | click **Cancel** | Popover still open, field "Select assignees…", modal still open | PASS |
| AC6 | Leave starting later, inside today → due | Today's leave set to pending; due set to Dec 17 7:00 PM; pick Danessa | Dialog "Paid time off, 15-Dec-2026, Tue → 16-Dec-2026, Wed" | PASS |
| AC7 | No leave in window → assign directly (**no-regression**) | Due Dec 10, only the Dec 15–16 leave approved | No dialog; Danessa assigned directly | PASS |
| AC8 | Pending leave today → no dialog | Dec 10 leave `pending`, pick Danessa | No dialog (same run as AC7) | PASS |
| AC9 | PM on ticket detail | helpdesk@webriq.us temporarily switched to **PM** by the user; ticket `46305B0C01-TKT0001` (test project, due 2026-09-21) → Assignee → Danessa helpdesk | Dialog "Paid time off, 10-Dec-2026, Thu" (overdue due date → today window). **Cancel** → no `/api/` request, DB `assignees: null` | PASS |
| AC10 | Developer: no dialog, calendar 403 | Signed in as Brandon Dwite Cobacha (**Developer**, not a Test User); Peak Pro Financial (`DE465E52-PROJ-01`) → New Task → Assignee → Danessa helpdesk (on approved leave today) | No dialog, assigned directly; the only `GET /api/hr/calendar?from=2026-12-10&to=2026-12-10` returned **403**; modal cancelled, nothing created | PASS |
| AC11 | Remove via chip ✕ → no dialog (**no-regression**) | chip "Remove Danessa helpdesk@webriq.us" | Removed, no dialog | PASS |
| AC12 | Strip for admin when someone is out; link | `/dashboard` with the Dec 10 leave approved | Strip "Out today: Danessa helpdesk@webriq.us" + "View calendar" + ✕ under the header; link opened `/hr/calendar` | PASS |
| AC13 | Dismiss persists for the day | ✕ on `/hr`, then load `/dashboard` | Strip hidden; `localStorage.hr-out-strip-dismissed = "2026-12-10"` | PASS |
| AC14 | No strip when nobody is out / for developers | Dec 10 leave `pending` → reload | No strip (nobody approved out). Developer with someone out today: no strip and **0** `/api/hr/calendar` requests on page load. PM with someone out: strip shown | PASS |
| AC15 | Calendar + `/hr` panel unchanged (**no-regression**) | `/hr/calendar` month view; `/hr` overview | Month grid shows Danessa on Dec 10, 15, 16 and holidays as before; `/hr` "Who's out today" lists Danessa, "Out today" stat = 1 | PASS |
| AC16 | Assignee without an HR record | — | not run: needs a project member with no `hr_employees` row and leave data; by construction `profile_id` can't match | SKIPPED |

Other observations:
- `GET /api/hr/calendar` now returns `profile_id` (`Danessa helpdesk@webriq.us / a2a74a9d`).
- Over the AC3–AC11 run, only 2 `/api/hr/calendar` requests were made (strip + picker), so the per-window cache works.
- The strip renders a moment after the page shell, because it's fetched client-side. The first screenshot taken right after navigation didn't include it yet; it was there ~1 s later. Expected for a client fetch; noted, not a defect.
- The Quality Gate's "click before the leave fetch resolves" race was **not** observed: each pick came ≥1 s after opening the picker.

## Evidence

- Strip: `/var/folders/fl/98msvxpn1_710bjx50tt3m640000gn/T/claude-chrome-screenshots-lPe33H/screenshot-1796878517346-0.png`
- AC3 dialog: `/var/folders/fl/98msvxpn1_710bjx50tt3m640000gn/T/claude-chrome-screenshots-lPe33H/screenshot-1796878641047-1.jpg`
- AC6 dialog: `/var/folders/fl/98msvxpn1_710bjx50tt3m640000gn/T/claude-chrome-screenshots-lPe33H/screenshot-1796878726202-2.jpg`
- AC9 dialog (PM, ticket detail): `/var/folders/fl/98msvxpn1_710bjx50tt3m640000gn/T/claude-chrome-screenshots-lPe33H/screenshot-1796879388150-3.jpg`
(Temp files outside the repo; they may be cleared.)

## Not covered

- The task-row / ticket-list inline pickers (PATCH on confirm). Same component and `toggle()` path as the modal, but not clicked in this run.
- AC16 (assignee with no HR record).

Operator follow-up: helpdesk@webriq.us was switched to PM for AC9. **Set it back to Super Admin.**
