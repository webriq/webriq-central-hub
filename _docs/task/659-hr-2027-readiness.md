# 659 — HR module ready for 2027: daily "Who's out today", admin notification, per-person + prorated PTO

**Type:** feature · **Priority:** HIGH · **Migration:** `234_hr_2027_readiness.sql` (written, not applied) · **Date:** 2026-12-09
**Status:** Implemented 2026-12-09 — `tsc`, eslint (HR files) and `659-hr-2027.check.ts` pass; migration 234 written, not applied; browser acceptance not run

## Context

WebriQ moves leave tracking from Zoho People to the Hub's HR module (task 435) on **2027-01-01**.
**No Zoho People data is imported.** Everyone starts 2027 fresh, so no opening-used adjustments are needed.

The 2026-12-09 audit checked 9 requirements against the code:

| # | Requirement | Status before this task |
|---|---|---|
| 1 | Admin sets holiday dates | Done (`/hr/holidays`) |
| 2 | Admin allocates PTO / sick credits like Zoho People | **Partly done:** one company-wide allotment per type, no per-person value, no proration for new hires → **Part C** |
| 3 | Staff files leave like Zoho People | Done (`/hr/my-leave`) |
| 4 | Admin is notified when someone files | **Gap:** admins aren't notified when a reporting manager is set → **Part B** |
| 5 | Admin approves / rejects | Done (`/hr/leave-requests`) |
| 6 | Staff notified of the decision | Done (`notifyDecision`, in-app + push) |
| 7 | Admin + PM leave calendar | Done (`/hr/calendar`) |
| 8 | Credits deducted on approval | Done (credits calculated from approved requests each time they're shown) |
| 9 | Daily "who's on leave" notice for admin + PM | **Missing** → **Part A** |

## Decisions (asked via AskUserQuestion, 2026-12-09)

| # | Decision | Status |
|---|---|---|
| D1 | New leave request notifies the **reporting manager AND all admins** (`super_admin`, `admin`, `hr`). The actor is never notified. | RESOLVED |
| D2 | Daily "Who's out today" goes to **admins + PMs**, **in-app + push**. | RESOLVED |
| D3 | Daily notice is created at **07:00 Asia/Manila** (`0 23 * * *` UTC). It lists every **approved** leave of any type covering the day. If nobody is out, nothing is sent. | RESOLVED |
| D4 | A leave covering today that is approved **after** the daily notice sends a short **"Also out today: <name>"** update to the same recipients. | RESOLVED |
| D5 | Admins can set a **per-person allotment** that overrides the company-wide number for a period. | RESOLVED |
| D6 | **Automatic proration for new hires**: `round(allotted × days from start date to period end ÷ days in period)`, rounded to a whole day. Checked against the sheet: Nicole, 2026-09-21: 12 × 102/365 = 3.35 → **3**; Paul, 2026-10-05: 12 × 88/365 = 2.89 → **3**. | RESOLVED |
| D7 | Proration applies to **Paid time off only** (`hr_leave_types.code = 'paid_time_off'`). Sick leave and mandatory holidays stay at the full amount. | RESOLVED |
| D8 | Sick / unpaid leave is **not** deducted from PTO, and there's no salary-deduction flag. Each type keeps its own credits; admins handle any overflow manually. No change needed. | RESOLVED |
| D9 | Credits **reset on Jan 1 with no carry-over**. This is already how the model works (one allotment period per type per year). It needs operator setup only, no code. | RESOLVED |

Assumptions (small; reverse in one place):
- A-1 The daily notice runs on **working days only** (Mon–Fri, not a holiday), matching leave-day counting (A8 in 435). Change: one check in the route.
- A-2 Precedence for allotted days: **per-person override > PTO proration > period default**. An override always wins, even for a new hire.
- A-3 A start date **after** the period ends → 0 PTO for that period. A start date on or before `period_start` → full amount.

## Part A — Daily "Who's out today" (D2–D4, A-1)

- **migration 234:** `public.hr_whos_out_digests` (`digest_date date primary key`, `sent_at timestamptz default now()`, `leave_count int not null`). RLS enabled, no policies (service role only, like `hr_holiday_reminders_sent`).
  A row is inserted **every working day the job runs**, even with 0 leaves. That row is how D4 knows the notice already went out.
- **pg_cron** `hr-whos-out-digest`, `0 23 * * *` (07:00 Manila), Vault `app_base_url` / `cron_secret_key`. Same `alter_job`-else-`schedule` block as `hr-holiday-reminders` in 165.
- **New route** `src/app/api/hr/whos-out-digest/route.ts` (copy the auth + dedupe pattern from `holiday-reminders/route.ts`):
  1. Accept the `x-cron-secret` header, or an HR manager's session for a manual re-run.
  2. Get `today = todayInTz()`. Skip on weekends and holidays (`loadHolidayDates`).
  3. Insert the `hr_whos_out_digests` row **first**. A unique violation means today's notice was already sent, so stop.
  4. Load today's approved leaves with `adminClient` (no session). Use the same select as `loadCalendarLeaves`, filtered to `status='approved'`, `start_date <= today <= end_date`. Use a shared helper instead of a copy.
  5. If there are 0 leaves, update `leave_count = 0` and stop. Otherwise notify every `profiles.role in (MANAGER_ROLES ∪ 'pm')`:
     `type: "hr_whos_out"`, title `"Out today · N"`, body `"Ana (Paid time off), Ben (Personal and sick leave, half day) …"` (cut off after 6 names: `"+N more"`), `url: V2_ROUTES.HR_CALENDAR`. Send in chunks of 25, like the holiday reminders.
- **Late update (D4)** in `PATCH /api/hr/leave-requests/[requestId]`: on `approve`, if `start_date <= today <= end_date` **and** today's `hr_whos_out_digests` row exists, send `"Also out today"` / `"<name> · <type>"` to the same recipients, excluding the approver. It must not block: `.catch` + `console.error`, like the other notifications in that route.
- Recipient lookup moves to `src/lib/hr/notify.ts`: `notifyWhosOut()` + `notifyAlsoOut()` sharing one `whosOutRecipientIds()`.
- **`/hr` overview:** also show the "Who's out today" panel and the "Out today" stat to **PMs** (`canSeeCalendar(viewer)` instead of `manager`).

## Part B — Admins always notified of new requests (D1)

- `notifyRequestCreated` in `src/lib/hr/notify.ts`: recipients = the reporting manager's profile ∪ `managerProfileIds()`, with duplicates removed and the actor left out. The notification's wording doesn't change.

## Part C — Per-person allotments + new-hire PTO proration (D5–D7, A-2, A-3)

- **migration 234:** `public.hr_leave_allotment_overrides`
  (`id`, `employee_id → hr_employees on delete cascade`, `period_id → hr_leave_allotment_periods on delete cascade`,
  `days_allotted numeric(5,2) not null check (>= 0)`, `note text`, `created_by uuid`, `created_at`, `unique (employee_id, period_id)`).
  RLS copies `hr_leave_adjustments`: managers (`super_admin/admin/hr`) all; the employee reads their own; reporting managers read their direct reports' rows.
  Rollback `supabase/rollbacks/234_hr_2027_readiness_down.sql`.
- **Start date:** `hr_employees.date_hired` exists but nothing writes it. Add a **Start date** column + `DateField` on `/hr/people` (managers only). `PATCH /api/hr/people/[employeeId]` accepts `{ managerId?, dateHired? }`; widen `managerSchema` → `employeeUpdateSchema`, where at least one key is required. `loadEmployees()` also selects `date_hired`.
- **Credit maths** (`src/lib/hr/credits.ts`, pure):
  - New `allottedFor({ period, typeCode, dateHired, override })` → `{ allotted, source: 'period' | 'prorated' | 'override' }`, following A-2 / A-3 / D6 / D7. `null` (unlimited) is never prorated.
  - `computeCredits` input gains `dateHired: string | null` and `overrides: { period_id, days_allotted }[]`. `CreditSummary` gains `allottedSource`.
  - Day counts use date strings only (`src/lib/hr/dates.ts`), never `new Date("YYYY-MM-DD")`.
- **Loaders:** `loadCreditsFor(employeeId, today)` also loads the employee's `date_hired` + overrides. Every caller (overview, `/hr/my-leave`, the approval warning in the PATCH route) picks this up automatically.
- **UI:**
  - `/hr/people`: a row action **"Set allotment"**, a modal modelled on `_opening-used-modal.tsx`. Pick a leave type → current period. It shows the prorated / default value as the placeholder. Enter days + a note, or **Reset to default** (DELETE).
  - `CreditList`: when `allottedSource !== 'period'`, a small pill "Prorated" / "Custom" next to the allotted figure (hand-rolled `rounded-full text-[10px]` pill, per conventions).
- **New route** `src/app/api/hr/leave-allotment-overrides/route.ts`: `PUT` (upsert on `employee_id, period_id`) + `DELETE`. Managers only (`guard("manager")`), zod-validated, session client.

## Out of scope

- Zoho People import (dropped: HR starts fresh in 2027).
- Sick → PTO overflow and salary-deduction flags (D8).
- Carry-over and accrual (D9).
- Attendance tracking.
- Email or Cliq delivery of the daily notice (in-app + push only).

## Files

| File | Change |
|---|---|
| `supabase/migrations/234_hr_2027_readiness.sql` | New: 2 tables + RLS + pg_cron job (written, not applied) |
| `supabase/rollbacks/234_hr_2027_readiness_down.sql` | New |
| `src/types/database.ts` | Add the 2 tables |
| `src/app/api/hr/whos-out-digest/route.ts` | New (Part A) |
| `src/app/api/hr/leave-requests/[requestId]/route.ts` | D4 late update |
| `src/app/api/hr/leave-allotment-overrides/route.ts` | New (Part C) |
| `src/app/api/hr/people/[employeeId]/route.ts` | Accept `dateHired` |
| `src/lib/hr/notify.ts` | D1 recipients; `notifyWhosOut`, `notifyAlsoOut` |
| `src/lib/hr/credits.ts` | `allottedFor`, overrides + proration in `computeCredits` |
| `src/lib/hr/queries.ts`, `queries-requests.ts` | `date_hired`, overrides, shared "approved leaves on a date" loader |
| `src/lib/hr/schemas.ts`, `types.ts` | `employeeUpdateSchema`, `overrideSchema`, `allottedSource` |
| `src/app/(hub)/hr/page.tsx` | Who's-out panel + stat for PMs |
| `src/app/(hub)/hr/people/_people-table.tsx` (+ new `_allotment-override-modal.tsx`, `_start-date-cell.tsx` if the table goes over budget) | Start date + Set allotment |
| `src/app/(hub)/hr/_components/credit-list.tsx` | Prorated / Custom pill |
| `_docs/task/659-hr-2027.check.ts` | Pure checks (below) |

## Checks

**Pure** (`npx tsx _docs/task/659-hr-2027.check.ts`):
- PTO 12, period 2026-01-01..2026-12-31: hired 2026-09-21 → 3; 2026-10-05 → 3; 2026-01-01 → 12; 2025-06-01 → 12; 2027-02-01 → 0.
- Same hire dates on *Personal and sick leave* → full amount (D7).
- An override of 5 beats proration (A-2); `days_allotted null` stays unlimited.
- `remaining = allotted − approved − days_used_before`, still correct with an override.

**Static:** `npx tsc --noEmit`, `pnpm lint`.

**Browser / manual** (after migration 234 is applied):
1. Staff with a reporting manager files leave → the manager **and** every admin get the notification; the filer doesn't.
2. Approve a leave covering today → `POST /api/hr/whos-out-digest` as an admin → admins + PMs get "Out today · 1"; a second POST sends nothing.
3. Approve another leave covering today → "Also out today" arrives; with no digest row yet, it doesn't.
4. On a Saturday or holiday the route returns `skipped` and sends nothing.
5. Set a start date of 2027-03-15 on `/hr/people` with a 2027 PTO period of 12 → that person's credits show 10 "Prorated" (12 × 292/365 = 9.6 → 10). Set an override of 8 → shows 8 "Custom"; Reset → back to 10.
6. A PM sees the "Who's out today" panel on `/hr`; plain staff don't.

## Operator setup before 2027-01-01

1. Apply migration 234 (and confirm 165 + the `hr-holiday-reminders` cron are live).
2. `/hr/leave-credits`: create **2027-01-01 → 2027-12-31** periods: Paid time off 12, Personal and sick leave and Mandatory holidays at the agreed values.
3. `/hr/holidays`: enter the 2027 holidays (the seed button only covers 2026).
4. `/hr/people`: set **Reporting to** and **Start date** for everyone (start date matters for anyone hired in 2027).

## Quality Gate Notes

### Result
PASS (2026-12-09)

### Standards Review
- `tsc --noEmit`, eslint (HR + timer files) and `659-hr-2027.check.ts` pass.
- Fixed: duplicate doc comment on `loadCalendarLeaves`.
- `adminClient` in `whos-out-digest` matches the holiday-reminders cron pattern (no session); notifications push by default (D2 in-app + push).

### Deviations
- Minor: the modal saves per period one request at a time; a failure mid-way leaves earlier periods saved (the error is shown; re-saving is idempotent).
- Minor: the digest row is inserted before sending, so a failed send isn't retried that day (by design, doc Part A step 3).

### Required Fixes
- None.
