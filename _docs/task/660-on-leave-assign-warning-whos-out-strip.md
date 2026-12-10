# 660 — "On leave" warning when assigning + Hub-wide "Out today" strip

**Type:** feature · **Priority:** HIGH · **Migration:** none · **Date:** 2026-12-10
**Recommended Tier:** balanced
**Status:** Planned — awaiting review

## Overview

The leave checklist from 2026-12-10 was checked against the code. Almost everything already exists (task 435 = HR module, task 659 = 2027 readiness). Two gaps remain, and this task closes them:

1. **Assign-to-someone-on-leave confirmation** (Admin + PM): nothing exists today.
2. **Daily "who's out" bar** (Admin + PM): 659 sends a 07:00 notification + push and has a panel on `/hr`, but there's no bar you see without opening anything.

### Audit (evidence, re-checkable)

| Role | Requirement | Status | Where |
|---|---|---|---|
| Admin | Set holiday dates | ✅ Done | `/hr/holidays` (`src/app/(hub)/hr/holidays/`, `api/hr/holidays`) |
| Admin | Allocate PTO / sick credits | ✅ Done | `/hr/leave-credits` (company-wide periods) + `/hr/people` → "Set allotment" per person + new-hire PTO proration (659 Part C) |
| Admin | Notified when someone files | ✅ Done (659 Part B) | `notifyRequestCreated` in `src/lib/hr/notify.ts`: reporting manager ∪ all admins |
| Admin | Approve / reject | ✅ Done | `/hr/leave-requests` (`_decision-actions.tsx`, `PATCH api/hr/leave-requests/[requestId]`) |
| Admin + PM | Monthly leave calendar | ✅ Done | `/hr/calendar` (month + week views); `canSeeCalendar` = manager ∪ pm (`src/lib/hr/access.ts:42`) |
| Admin + PM | Daily "who's on leave today" | ⚠️ Partly: 07:00 bell + push (`api/hr/whos-out-digest`), "Who's out today" panel on `/hr` (`hr/page.tsx:26`). **No always-visible bar** → **Part B** |
| Admin + PM | Confirm dialog when assigning a task/ticket to someone on leave | ❌ Missing → **Part A** |
| Staff | Notified of the decision | ✅ Done | `notifyDecision` (in-app + push) |
| All | Credits updated / deducted after approval | ✅ Done | credits are computed from approved requests every time they're shown (`computeCredits`, `loadCreditsFor` in `src/lib/hr/queries-requests.ts:103`); visible on `/hr/my-leave` + `/hr` overview |

Note: 659's browser acceptance is still pending, so the ✅ rows from 659 are "built", not yet "browser-verified".

## Decisions (asked via AskUserQuestion, 2026-12-10)

| # | Decision | Status |
|---|---|---|
| D1 | Warning window: any **approved** leave overlapping **today → the task/ticket due date**; **today only** when there's no due date. | RESOLVED |
| D2 | Daily bar: a **Hub-wide strip under the header** for admins + PMs, "Out today: Ana, Ben (+2)", linking to `/hr/calendar`, dismissible for the day, hidden when nobody is out. | RESOLVED |

Assumptions (small; reverse in one place):
- A-1 Only **approved** leave triggers the warning (pending leave may still be rejected). Change: one filter in `loadCalendarLeaves` callers.
- A-2 The warning shows only to viewers who can see the calendar (admins + PMs). The calendar route already returns 403 to everyone else, so a developer assigning a task sees no dialog and no leave data leaks. This matches the requirement (Admin + PM only).
- A-3 The window is capped at 100 days (the calendar route's limit): `to = min(due, today + 99)`.
- A-4 Dismissing the strip lasts until the next Manila day (`localStorage` key `hr-out-strip-dismissed` = today's date).

## Out of scope / must not change

- No change to how leave is filed, approved, notified or counted (659 owns that).
- No change to who can assign tasks/tickets, or to the PATCH/POST task/ticket APIs: this is a client-side confirmation only. MCP tools and Desk/Zoho imports assign without a dialog.
- No "On leave" pill in the member list (skipped; the dialog is the requirement).
- No warning on read-only pickers (`editable={false}`, e.g. `dashboard/tasks/_all-tasks-index.tsx:338`).
- Legacy `projects-old/` pages are not touched.

## Proposed file changes

| File | Change |
|---|---|
| `src/lib/hr/types.ts` | `CalendarLeave` gains `profile_id: string \| null` |
| `src/lib/hr/queries-requests.ts` | `SELECT` joins `employees:hr_employees(full_name, profile_id)`; `loadCalendarLeaves` maps `profile_id` |
| `src/app/(hub)/projects/_shared/_use-leaves-in-window.ts` (new) | client hook: fetch `GET /api/hr/calendar?from=&to=` once per window (module-level cache), 403/error → `[]` |
| `src/app/(hub)/projects/_shared/_assignee-multi-select.tsx` | optional `dueDate?: string \| null` prop; on **adding** an assignee with leave in the window, open `ConfirmDialog` instead of calling `onChange` |
| 6 editable callers (below) | pass `dueDate` |
| `src/app/(hub)/_components/whos-out-strip.tsx` (new) | the Hub-wide strip |
| `src/app/(hub)/_components/v2-hub-shell.tsx` | render `<WhosOutStrip>` between `V2HubHeader` and the content row, for manager/pm roles only |

Editable `AssigneeMultiSelect` callers (from `grep -rn "<AssigneeMultiSelect" src`):
- `src/app/(hub)/desk/tickets/_filed-issues-table.tsx:221`
- `src/app/(hub)/projects/legacy/[projectId]/tickets/[ticketId]/_ticket-detail.tsx:302`
- `src/app/(hub)/projects/[classification]/[projectId]/tickets/[ticketId]/_ticket-detail.tsx:305`
- `src/app/(hub)/projects/_shared/_task-row.tsx:239`
- `src/app/(hub)/projects/_shared/_ticket-list-view.tsx:344`
- `src/app/(hub)/projects/_shared/_create-task-modal.tsx:433` (due = the form's `dueValue` date part via `splitDateTimeValue`)
- `src/app/(hub)/projects/_shared/_create-ticket-modal.tsx:333` (same)

Re-run the grep before starting: any new editable caller also gets `dueDate`. A caller without `dueDate` still gets the today-only check (D1).

## Code context

- `GET /api/hr/calendar` (`src/app/api/hr/calendar/route.ts`) already does exactly the lookup: `guard("calendar")` (managers + PMs), validates `from`/`to`, ≤100 days, returns `{ leaves: CalendarLeave[], holidays }`. **Reuse it; no new route.**
- `CalendarLeave` today carries `employee_id` (= `hr_employees.id`), **not** the profile id. Assignee ids are `profiles.id`, hence the `profile_id` addition. `hr_employees.profile_id` exists (`EmployeeRow.profile_id`, `types.ts`).
- `todayInTz()` / `addDays()` (`src/lib/hr/dates.ts`) are pure and client-safe (`HR_TIMEZONE` falls back to `Asia/Manila` in the browser). Never `new Date("YYYY-MM-DD")`.
- `tierForRole(role)` (`src/lib/hr/roles.ts`, client-safe) → `"manager" | "pm"` decides whether the shell mounts the strip; `V2HubShell` already has `userRole`.
- `ConfirmDialog` (`src/components/ui/confirm-dialog.tsx`): `{ open, title, body, confirmLabel, tone, onConfirm, onCancel }`. Use `tone="neutral"`.
- `AssigneeMultiSelect.toggle(id)` (`_assignee-multi-select.tsx:175`) is the single add path; the chip ✕ (`:333`) only removes, so it needs no check.
- `WhosOutList` (`hr/_components/whos-out-list.tsx`) is the `/hr` panel; the strip is a one-line summary, not a reuse of it.
- Overlap test for a leave: `leave.start_date <= to && leave.end_date >= from` (the route already filters on this; the hook only filters by `profile_id`).

## Implementation steps

### Part A — confirm on assigning someone on leave (D1, A-1..A-3)
1. `types.ts` + `queries-requests.ts`: add `profile_id` to the select and the mapping. Check the other `CalendarLeave` consumers still compile (`notify.ts`, `whos-out-digest`, calendar views).
2. `_use-leaves-in-window.ts`: `useLeavesInWindow(enabled, dueDate)` → `CalendarLeave[]`. `from = todayInTz()`, `to = clamp(dueDate ?? from, from, addDays(from, 99))`; if `dueDate < from`, use `from`. Fetch only when `enabled` (picker editable **and** opened). Cache the promise by `from|to` in a module `Map`. Non-OK response → `[]` (silent; 403 is the expected answer for developers).
3. `AssigneeMultiSelect`: in `toggle(id)`, when adding and `leaves.some(l => l.profile_id === id)`, set `pending = { id, leaves }` instead of calling `onChange`. Render `ConfirmDialog`:
   - title: `"<Name> is on leave"`
   - body: `"<Type>, <Dec 22 – Dec 24> (half day). Assign anyway, or cancel to pick someone else."` (one line per leave, max 3; use `formatDate`).
   - confirm → `onChange([...value, id])`, close; cancel → close, keep the popover open so they can pick another person.
   - The dialog must sit above the popover portal (check z-index against `POPOVER_ROOT_ATTR`) and an outside-click on the dialog must not be read as "close popover".
4. Pass `dueDate` from each caller listed above.

### Part B — "Out today" strip (D2, A-4)
5. `whos-out-strip.tsx` (client): on mount, `today = todayInTz()`; if `localStorage["hr-out-strip-dismissed"] === today` render nothing; else fetch `/api/hr/calendar?from=today&to=today`. 0 leaves / error → nothing. Otherwise a slim row: `CalendarCheck` icon + "Out today:" + up to 3 names (+ "+N more") + link "View calendar" → `V2_ROUTES.HR_CALENDAR`, and an icon button `aria-label="Dismiss for today"` (`X`). Light/dark via `isDark` if the shell passes it, else follow the header's classes. Static Tailwind classes, no `style`.
6. `v2-hub-shell.tsx`: render it below `V2HubHeader` when `tierForRole(userRole)` is `"manager"` or `"pm"`.

## Acceptance criteria

| # | Check | Expected | When |
|---|---|---|---|
| AC1 | `npx tsc --noEmit` | 0 errors | pre-merge |
| AC2 | `npx eslint` on the changed files | 0 errors | pre-merge |
| AC3 | As admin, with an approved leave for user X covering today: open a task row's assignee picker, pick X | Dialog "X is on leave" with type + dates; task not yet updated (Network: no PATCH) | pre-merge, browser |
| AC4 | AC3 → "Assign anyway" | PATCH sent, X shown as assignee | pre-merge, browser |
| AC5 | AC3 → Cancel | No PATCH, popover still open, X not assigned | pre-merge, browser |
| AC6 | New Task modal, due date 7 days out, X has approved leave starting in 3 days (not today) | Dialog shows | pre-merge, browser |
| AC7 | Same as AC6 but **no** leave in window (leave ends yesterday, or starts after the due date) | No dialog, assigns directly (**no-regression**) | pre-merge, browser |
| AC8 | Pending (not approved) leave covering today | No dialog (A-1) | pre-merge, browser |
| AC9 | As PM: AC3 on a ticket detail page | Dialog shows | pre-merge, browser |
| AC10 | As developer with assign rights: pick X (on leave) | No dialog; Network shows `/api/hr/calendar` 403 only, no leave data returned (A-2) | pre-merge, browser |
| AC11 | Removing an assignee via chip ✕ or re-toggle | No dialog (**no-regression**) | pre-merge, browser |
| AC12 | As admin/PM with ≥1 approved leave today: any Hub page | Strip "Out today: …" under the header; link opens `/hr/calendar` | pre-merge, browser |
| AC13 | Dismiss the strip, reload | Stays hidden today; `localStorage.hr-out-strip-dismissed` = today | pre-merge, browser |
| AC14 | Nobody out today, or logged in as developer | No strip; developer sends no `/api/hr/calendar` request | pre-merge, browser |
| AC15 | `/hr/calendar` month view + `/hr` "Who's out today" panel | Unchanged (**no-regression** for the `profile_id` addition) | pre-merge, browser |
| AC16 | Assign on a project with no `hr_employees` row for the assignee (e.g. contractor) | No dialog, no error (`profile_id` doesn't match) | pre-merge, browser — manual, needs such a user |

## Verification

`npx tsc --noEmit`; eslint on changed files; browser steps above with a test leave (create + approve one via `/hr/my-leave` → `/hr/leave-requests` on a test user; delete it afterwards).

## Coordination

- **659 (In Progress)** — shares `src/lib/hr/queries-requests.ts` (`loadCalendarLeaves`, used by 659's `whos-out-digest` + `notifyAlsoOut`) and `src/lib/hr/types.ts`. **Land after 659.** This task only adds a field; it must not change 659's behaviour (AC15).
- No other Planned / In Progress task edits `_assignee-multi-select.tsx`, `v2-hub-shell.tsx` or the 7 callers (checked: `grep -l` across `_docs/task/*.md` only hit completed tasks).

## Open Decisions

None (D1, D2 resolved 2026-12-10).

## Operator Steps

None: merge is enough (no migration, no new env var, no cron).

## Baseline (2026-12-10, before changes)

- `npx tsc --noEmit`: 0 errors.
- AC3–AC14 (behaviour): fail by construction. There's no on-leave dialog and no strip in the code (`grep -rn "on leave" src` outside `/hr` had no UI hits).

## Implementation Notes

### What Changed
- `CalendarLeave` now carries `profile_id` (the `hr_employees` join selects it), so leaves can be matched to task/ticket assignees.
- `AssigneeMultiSelect` takes an optional `dueDate`. When the picker is editable and open, it loads approved leaves for today → due date (today only without a due date, capped at 100 days) from the existing `GET /api/hr/calendar`. Adding someone on leave opens `ConfirmDialog` ("<Name> is on leave", type + dates, max 3) with **Assign anyway** / **Cancel**. Cancel keeps the popover open. Removing never asks.
- The dialog renders **inside the popover's portal panel**, so the popover's outside-click handler and the create modals' `POPOVER_ROOT_ATTR` check treat its clicks as inside the popover.
- All 7 editable callers pass `dueDate` (create modals pass the `datetime-local` value; the hook cuts it to the date).
- New `WhosOutStrip` under `V2HubHeader`, mounted only for HR tier `manager` / `pm`: "Out today: Ana, Ben (half day) +2 more", **View calendar** link, **Dismiss for today** button (`localStorage["hr-out-strip-dismissed"]` = Manila date).

### Files Changed
- `src/lib/hr/types.ts`: `CalendarLeave.profile_id`.
- `src/lib/hr/queries-requests.ts`: select `hr_employees(full_name, profile_id)` and map `profile_id`. The shared `SELECT` also feeds `loadLeaveRequests`, which only reads `full_name`, so nothing changes there.
- `src/lib/hr/notify.ts`: `notifyAlsoOut` / `leaveLabel` take `Omit<CalendarLeave, "profile_id">` (the approve route builds that object without it).
- `src/app/(hub)/projects/_shared/_use-leaves-in-window.ts` (new): `leaveWindow()` + `useLeavesInWindow()`.
- `src/app/(hub)/projects/_shared/_assignee-multi-select.tsx`: `dueDate` prop, the leave check in `toggle()`, `ConfirmDialog`.
- Callers: `desk/tickets/_filed-issues-table.tsx`, `projects/legacy/[projectId]/tickets/[ticketId]/_ticket-detail.tsx`, `projects/[classification]/[projectId]/tickets/[ticketId]/_ticket-detail.tsx`, `projects/_shared/_task-row.tsx`, `_ticket-list-view.tsx`, `_create-task-modal.tsx`, `_create-ticket-modal.tsx`.
- `src/app/(hub)/_components/whos-out-strip.tsx` (new), `v2-hub-shell.tsx` (mount, role-gated).
- `_docs/task/660-leave-window.check.ts` (new): assert check for the window logic.

### Deviations From Plan
- `notify.ts` was touched (not listed): the type change made the approve route's hand-built leave object fail `tsc`. `Omit<…>` keeps 659's behaviour unchanged.
- The strip is light-only, like `V2HubHeader` (the header has no `isDark` handling to follow).
- Leave data is cached per window for the page's lifetime (`shortcut:` comment in the hook). A leave approved after the first lookup is seen after a reload.

### Verification Run
- `npx tsc --noEmit`: PASS (baseline 0 errors → now 0).
- `npx eslint` on the 14 changed files: 1 error, **pre-existing**: `v2-hub-shell.tsx:68` `react-hooks/set-state-in-effect` on `setMobileNavOpen` (task 512 code, not touched here). No findings in the new or changed lines.
- `npx tsx _docs/task/660-leave-window.check.ts`: PASS (6 asserts: no due date, empty due, due date, datetime value, overdue, 100-day cap).
- `npx tsx _docs/task/659-hr-2027.check.ts`: PASS (no regression in 659's pure logic).
- AC3–AC16 (browser): **NOT RUN**. No dev server was running, and they need an approved leave on a Test User, which is a DB write that needs the user's go-ahead (memory: verify IDs before DB writes). Left for the `test` stage.

### Attempts That Failed
- None.

### Operator Steps
- None: merge is enough. No migration, env var or cron. Deploy set: the Next.js app only (all changed files are under `src/` and are imported only by app pages/routes).

## Quality Gate Notes

### Result
PASS

### Standards Review
- Changed files were taken from Implementation Notes (no `git diff`: CLAUDE.md forbids git commands). All 14 were read.
- No dead code, `any`, debug logging or secrets. New code is typed against `CalendarLeave`.
- One shared lookup path: both the picker and the strip use the existing `GET /api/hr/calendar` (no new route, no copy of the guard). The 403 for non-admin/PM is handled silently, on purpose (A-2).
- Dialog placement verified: `ConfirmDialog` renders inside the popover panel that carries `data-popover-root`. The popover's own outside-click handler checks `panelRef.contains()`, and other outside-click handlers use `closest('[data-popover-root]')` (`dashboard/timelogs/_time-logs-table.tsx:221`). So clicks in the dialog don't close the popover or the create modals. Task/ticket rows have no row-level `onClick`, so React portal bubbling can't trigger navigation.
- Conventions: Tailwind classes only, lucide icons, `aria-label` on the icon-only dismiss button, visible focus rings, `localStorage`/`fetch` only inside effects or handlers. The strip doesn't rely on colour alone (it has text + an icon).
- The pre-existing ESLint error at `v2-hub-shell.tsx:68` is out of scope; left as is.
- Acceptance criteria: AC1/AC2 ran; the window logic has a behavioural assert check (`660-leave-window.check.ts`, 6 cases). AC3–AC16 are browser steps, each with an observable pass/fail; all still to run in `test`.

### Deviations
- **Minor:** `src/lib/hr/notify.ts` changed (type only, `Omit<CalendarLeave, "profile_id">`) to keep 659's approve route compiling. No behaviour change. 659's check still passes.
- **Minor:** the strip is light-only, matching `V2HubHeader`, which has no dark variant.
- **Minor (known limit):** leave data is fetched when the picker opens. A click on someone **before** that fetch resolves (first open, slow network) adds them without the dialog. Cached per due-date window, so later opens are instant. Prefetching for every row would cost a request per distinct due date on list pages. Accepted; the `test` stage should note whether it's noticeable.
- **Minor (pre-existing):** `ConfirmDialog` has no `role="dialog"` or focus trap, and Escape closes the whole popover (the dialog included). This is the shared component's existing behaviour; not changed here.

### Required Fixes
- None.
