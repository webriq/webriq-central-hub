# 513: `sla_policies` + one severity vocabulary + stamp `inbox.first_response_at` on Hub replies

**Created:** 2026-12-03
**Priority:** HIGH (first-response capture must be live before 2027-01-01)
**Type:** feature + migration
**Recommended Tier:** balanced
**Status:** Planned (planning only; D1–D15 signed 2026-12-03, spec 1796287135-003b; no migration until the user approves implementation). D3, D9, D11, D12, D13 decided. The on-hold reason (D12) is task 533.

Part of Team Performance (spec `544f4de4-…`), Sprint 0.

---

## Overview

SLA compliance needs (a) a target per severity, (b) one severity per ticket, (c) a reliable first-response time. Findings from the code (corrections to the spec audit):

- **The Hub reply route is not `/api/reply/[id]/send`.** That route only flips a `reply_drafts` row (AI drafts on `classification_records`) to SENT and pings Cliq; it never touches `inbox`. Staff replies to customers go through `POST /api/desk/tickets/[ticketId]/reply` (Zoho Mail) and `replyOnDirectTicket()` (`src/lib/stackshift-support/direct-reply.ts`, StackShift direct). Both insert an `inbox_messages` row with `author_type='staff', visibility='public'`.
- **StackShift does not set `first_response_at`**; it sets only `sla_due_at` (`src/lib/stackshift-support/create-ticket.ts:89`). Only the Desk poll and the Desk import set it.
- **The Desk poll overwrites `first_response_at` on every run** with `ticket.customerResponseTime ?? null` (`src/app/api/cron/desk-ticket-poll/route.ts:344`), so a Hub stamp would be wiped. Zoho's `customerResponseTime` is not used at all (D13).
- **Four vocabularies, not three:** `tickets.severity` (None/Minor/Major/Critical/Show stopper), `tasks.priority` (CRITICAL/HIGH/NORMAL/LOW), meeting (Low/Medium/High/Critical) and **`inbox.priority` already `low|normal|high|critical`** — D9's recommended vocabulary exists on the SLA'd table today.
- **No "waiting on client" status exists on `inbox`.** Migration 124 collapsed `waiting_on_client → open`; statuses are `open|on_hold|escalated|closed`. The SLA pause rule has nothing to key on (see O2).

Smallest complete change:
1. `first_response_at` via an **AFTER INSERT trigger on `inbox_messages`** (covers both reply paths and any future one) + keep-earliest guard on `inbox` so the poll can't clobber it.
2. `sla_policies` table keyed by the `inbox.priority` values, seeded with the D3 targets.
3. Severity mapping as one pure TS function (scoring-time), not a column migration.

`sla_due_at` is **not** computed here: scoring (519) and escalation (524) derive deadlines from `created_at` + policy + business hours at read time. Stamping it would need a business-hours engine in SQL for no extra benefit.

## Requirements

- [ ] Trigger `inbox_stamp_first_response()` AFTER INSERT ON `inbox_messages` WHEN `new.author_type = 'staff' and new.visibility = 'public'`: `update inbox set first_response_at = new.created_at where id = new.inbox_id and first_response_at is null`.
- [ ] D13 (rewritten 2026-12-03, spec 1796288759-cb9d: Zoho Desk is deactivated; every ticket reply is sent from the Hub Desk, so first response = first public staff reply in the Hub Desk). **Cleanup:** remove the `first_response_at` write from the Desk poll upsert (`src/app/api/cron/desk-ticket-poll/route.ts:344`) and the Desk import row (`src/lib/migrate/desk-tickets-import.ts:232`), with a one-line comment that first response comes from Hub replies only. No 2027 ticket depends on these paths.
- [ ] Keep-earliest guard: BEFORE UPDATE trigger on `inbox`: `new.first_response_at := coalesce(old.first_response_at, new.first_response_at)`. Once the Hub trigger sets it, no writer can change or null it.
- [ ] `sla_policies (severity text primary key check in ('low','normal','high','critical'), response_value int not null, response_unit text not null check in ('window_minutes','business_days'), resolution_value int not null, resolution_unit text not null check (same), window_start time not null default '07:00', window_end time not null default '19:00', timezone text not null default 'Asia/Manila', updated_at, updated_by)`. RLS: staff read via `get_my_role()`; write admin/super_admin only.
  - **Choice stated (R1):** day targets are stored as **business days**, not as 720 window minutes. R1 defines a day target as "same time N business days later"; that equals +720 window minutes only for tickets created inside the window. For a ticket created at 22:00, +720 window minutes lands at 19:00 the next business day, while "same time" lands at 22:00. Storing the unit keeps the rule exact.
  - Hour targets count only window minutes (07:00–19:00 Mon–Fri Manila, `hr_holidays` excluded).
  - Seeded in the migration (`on conflict do nothing`): critical 60 window_minutes / 240 window_minutes; high 240 window_minutes / 1 business_day; normal 1 / 3 business_days; low 1 / 5 business_days.
  - The deadline arithmetic (`slaDeadline(createdAt, value, unit, holidays)`, which skips weekends and holidays and keeps the wall-clock time for business days) is 519's pure function with its own check; 513 only stores the policy.
- [ ] `src/lib/scorecard/severity.ts`: `toSlaSeverity(source: 'inbox'|'ticket'|'task', value)` → `'low'|'normal'|'high'|'critical'` (D9), with `severity.check.ts`. Map: inbox identity; tickets Show stopper→critical, Critical→critical, Major→high, Minor→normal, None→low; tasks CRITICAL/HIGH/NORMAL/LOW → lower-case. Only `inbox` feeds SLA (D11); the other maps serve the shared vocabulary and risk chips. Unknown/null → normal.
- [ ] `loadSlaPolicies()` helper (server, session client) returning a map; on `42P01` returns null so callers show "SLA policy not set up".

## Out of Scope / Must-Not-Change

- Business-hours/holiday arithmetic (519 loader, using `hr_holidays` via `src/lib/hr/queries.ts`).
- Settings UI to edit policies (later; operator seeds via SQL for Q1).
- Changing `inbox.priority`, `tickets.severity` or `tasks.priority` values or constraints.
- `/api/reply/[id]/send` and `reply_drafts` — unrelated to customer SLA; leave alone.
- Internal notes (`visibility` ≠ public) never count as a response.

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `supabase/migrations/NNN_sla_first_response.sql` | Create | Two triggers + `sla_policies` + RLS + the four D3 rows (`on conflict do nothing`, so later admin edits survive a re-run). |
| `src/app/api/cron/desk-ticket-poll/route.ts`, `src/lib/migrate/desk-tickets-import.ts` | Modify | Remove the `first_response_at` line (D13). |
| `src/lib/scorecard/severity.ts` + `severity.check.ts` | Create | Mapping (D9). |
| `src/lib/scorecard/sla-policies.ts` | Create | `loadSlaPolicies()`. |
| `src/types/database.ts` | Modify | `sla_policies`. |
| `_docs/task/513-sla.sql-check.mjs` | Create | PGlite: stamp once, internal note ignored, poll null/later value doesn't overwrite. |

## Code Context

- Desk reply insert: `src/app/api/desk/tickets/[ticketId]/reply/route.ts:205-221` (`author_type: "staff", visibility: "public"`).
- Direct reply insert: `src/lib/stackshift-support/direct-reply.ts:21-29` (same shape; also fires `stackshift_enqueue_staff_reply`, migration 171 — the new trigger is independent).
- StackShift inbound create also inserts `inbox_messages` (`create-ticket.ts:115`) — that is the client's first message (`author_type` client), must not stamp.
- Desk poll upsert: `desk-ticket-poll/route.ts:327-362`; Desk import: `src/lib/migrate/desk-tickets-import.ts:232`.
- Inbox unread trigger precedent on `inbox_messages`: migration 186.

## Implementation Steps

1. Migration (triggers + table + RLS + seed), idempotent. 2. PGlite check. 3. `severity.ts` + check. 4. `sla-policies.ts`. 5. Types, tsc.

## Acceptance Criteria

- [ ] A1 (pre-merge) `node _docs/task/513-sla.sql-check.mjs`: first public staff message stamps `first_response_at`; second doesn't change it; internal note and client message don't stamp; an `inbox` update setting it to null or any other time keeps the first value; an update on a row where it is null sets it.
- [ ] A2 (pre-merge) `npx tsx src/lib/scorecard/severity.check.ts` covers every value of all three source vocabularies (no unmapped input).
- [ ] A3 (post-deploy) reply to a test email ticket from `/desk/inbox/<id>` → `select first_response_at from inbox where id='<id>'` equals the message's `created_at`.
- [ ] A4 (pre-merge, PGlite) an `inbox` upsert that sets `first_response_at` to null or another time on a row that already has one keeps the first value (the guard, standing in for the deactivated poll).
- [ ] A4b (pre-merge) `grep -n first_response_at src/app/api/cron/desk-ticket-poll/route.ts src/lib/migrate/desk-tickets-import.ts` → only the D13 comment and the type field, no write.
- [ ] A5 (post-deploy) `select severity, response_value, response_unit, resolution_value, resolution_unit from sla_policies order by severity` matches the R1 seed above (4 rows); as `developer`, update → denied.
- [ ] A6 no-regression (post-deploy) StackShift direct reply still enqueues its outbox event (`stackshift_outbox` row created), Desk reply still emails.
- [ ] A7 no-regression (pre-merge) `npx tsc --noEmit` clean.

## Verification

```bash
npx tsc --noEmit
node _docs/task/513-sla.sql-check.mjs
npx tsx src/lib/scorecard/severity.check.ts
```

## Coordination

- **458 (Planned)** edits `desk/tickets/[ticketId]/reply/route.ts`; this task doesn't edit it (trigger only). No ordering needed.
- **452 / StackShift** — direct reply path untouched; trigger is additive.
- **511** — reopen/resume and waiting-on-client intervals read `status_events`; 513 depends on 511 for the SLA pause, not for first response.
- **519 / 524** consume `loadSlaPolicies()` and `toSlaSeverity()`.

## Open Decisions

- **O1 RESOLVED (D11) — SLA applies to `inbox` rows only**; severity = `inbox.priority`. `tickets` rows are not SLA-measured.
- **O2 RESOLVED (D12, as signed)** — "On hold" needs a reason (`waiting_on_client` | `third_party` | `internal_blocker`); only `waiting_on_client` pauses SLA. Column, validation and API are task 533; 511's `status_events.reason` carries it. 519 pauses only on `on_hold` events with reason `waiting_on_client`; holds with no reason (Desk-polled, pre-533) never pause.
- **O3 RESOLVED (R1)** — window 07:00–19:00 Mon–Fri Asia/Manila, `hr_holidays` excluded; hour targets in window minutes, day targets in business days (same wall-clock time).
- **O4 RESOLVED (D13, final)**: first response comes from Hub replies only; the poll and the import never write it, and there is no follow-up to restore them. Values already stored from Desk on pre-2027 tickets are left alone (outside Q1).
- **O5 RESOLVED (D9)** — map as in Requirements.

## Operator Steps

**Note: Zoho Desk crons (candidates to switch off, not changed by this task).** Only one Desk cron exists in the repo: pg_cron job `stackshift-desk-ticket-poll` (every 10 min, created by migration 148, calls `/api/cron/desk-ticket-poll`). A guarded unschedule script already exists: `supabase/manual/stackshift-stepdown/step-6_unschedule-desk-poll.sql` (it refuses while Desk-only StackShift tickets are in flight unless forced). Whether it was already run on production can't be told from the code: check with `select jobname, active, schedule from cron.job where jobname like '%desk%'`. The Desk import is a manual admin route (`/api/admin/zoho-import/desk-tickets`, `desk-archived-tickets`), not a cron. `ticket-email-poll` (migration 122) is Zoho **Mail**, not Desk, and is not a candidate.


1. Deploy the code change (poll/import line removed) **before** applying the migration, so the poll never writes a Zoho value into a row the guard would then lock. The code change is safe without the migration.
2. Apply migration on production before 2026-12-23 (after 511).
3. Seed rows ship in the migration; no separate step.
3. No cron, env or Vault change in this task.

## Compatibility Touchpoints

- None for MCP. Trigger adds one indexed update per staff reply.
