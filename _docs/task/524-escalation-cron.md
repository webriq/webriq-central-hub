# 524: Escalation cron: risk levels, alerts, all-hands, Cliq behind a flag

**Created:** 2026-12-03
**Priority:** HIGH (Sprint 2, Dec 21–23; G3 Dec 23)
**Type:** feature + migration (columns + pg_cron)
**Recommended Tier:** balanced
**Status:** Planned (planning only; no code until the user approves implementation)

Spec Escalation ladder; D10, R10, R15; S2, S3, S4.

---

## Overview

The ladder is computed by one cron route. It sets a separate **risk level** (it never touches the priority a person set) and alerts once per new raise.

| Level | Trigger | Told | Channel |
|-------|---------|------|---------|
| `stale` | in progress, no time log, comment or status change for **2 business days** (D10) | assignees | in-app only |
| `high_risk` | ≤ 2 business days to due date, not yet `ready_for_qa` / `for_client_approval` / closed | assignees + project owner PM | in-app + push |
| `critical` | ≤ 1 business day to due date (same exclusions) | all PMs + leadership (S4) | in-app + push + Cliq (when enabled) |
| `overdue` | past the committed date, no excused extension | all PMs + leadership; daily digest until closed | in-app + Cliq (when enabled) |
| `all_hands` | inbox ticket, priority `critical`, unresolved **2 wall-clock hours** after creation, any time of day (R10) | developers + PMs + leadership | push + Cliq dev channel (when enabled) |

Risk clears when the item reaches QA, client approval or closed, or when an excused extension moves the date.

## Requirements

- [ ] Migration:
  - `risk_level text null check (risk_level in ('stale','high_risk','critical','overdue','all_hands'))` and `risk_raised_at timestamptz` on `tasks` and `inbox`.
  - pg_cron jobs reading URL and secret from Vault (`app_base_url`, `cron_secret_key`), pattern from migration 171 lines 78–110:
    - `performance-escalation-daily`: 07:00 Mon–Fri Asia/Manila (= 23:00 UTC Sun–Thu)
    - `performance-escalation-allhands`: every 10 min
- [ ] Route `POST /api/cron/performance-escalation?scope=daily|allhands`.
  - Accepts `x-cron-secret` (= `CRONJOB_SECRET_KEY`) or a staff session, like the existing cron routes.
  - On a business day (`loadHolidayDates`) it computes each item's level:
    - Items are tasks at the lowest dated level (519 `itemsFromTree`) and inbox tickets.
    - The due date is the committed date (512 `committedDate`); for tickets it is the SLA resolution deadline (519 `slaDeadline`).
  - It writes the level only when it changes. It alerts only when the level is **raised** to a new value (R15: once per new raise). Lowering or clearing sends nothing.
  - The overdue digest is one message per recipient per day, listing all their overdue items.
- [ ] Stale = `status = 'in_progress'` and no `time_logs.date_logged`, `task_comments.created_at` or `status_events.at` for the task within the last 2 business days.
- [ ] Recipients:
  - assignees: `tasks.assignees` ∪ `assignee_id`
  - project owner PM: `project_members.is_owner`
  - all PMs: `profiles.role = 'pm'`
  - leadership: profile ids from an env var `PERFORMANCE_LEADERSHIP_PROFILE_IDS` (S4: Jun). Verify the id before setting it (memory rule: check name ↔ id).
- [ ] Test data (R15): items in test projects alert **in-app to Test Users only** (`profiles.is_test_user`), never push to others and never Cliq. Non-test items never alert Test Users specially.
- [ ] Channels:
  - `createNotification()` (`src/lib/notifications/index.ts:15`) always tries push. Add an optional `{ push?: boolean }` (default true) so `stale` stays in-app only. Callers that pass nothing are unchanged.
  - Cliq: replace the hard-coded `CLIQ_NOTIFICATIONS_ENABLED = false` (`src/lib/zoho/index.ts:468`) with `process.env.CLIQ_NOTIFICATIONS_ENABLED === "true"` (S3). Default stays off, so behaviour is unchanged until ops sets it.
  - Use `sendCliqNotification(msg, "pm" | "dev")`.
- [ ] `GET /api/performance/escalations?level=critical|overdue|high_risk|stale` (526's shape).
  - Returns items with a non-null `risk_level`: type, id, display_id, title, project, assignee, due, last activity, notified channels, plus a count per level.
  - Guard: `nav.team_performance`.
  - Test-project items are returned only to Test Users (R15).
  - R19: returns `{ items, counts, hidden_count }`. Items are filtered to projects the viewer can open (same rule as 519's measure pages); `counts` per level are computed from the visible items; `hidden_count` = the escalated items left out. Hidden rows expose no title, display ID, client name or UUID (519 `viewerProjectFilter()`).
- [ ] Every read paginates; test scope via `loadTestScope()`; the route uses `adminClient` (a cron service write, allowed).

## Out of Scope / Must-Not-Change

- Escalations page and risk chips (526). Notification preferences UI.
- Programme deliverables (O1). Filed `tickets` (not SLA'd, D11).
- Other `sendCliqNotification` callers: they follow the same env flag, so they stay off until ops enables it (note in Operator Steps).

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `supabase/migrations/NNN_escalation.sql` | Create | Columns + two pg_cron jobs (Vault). |
| `src/app/api/cron/performance-escalation/route.ts` | Create | Ladder, alerts, digest. |
| `src/app/api/performance/escalations/route.ts` | Create | 526 list. |
| `src/lib/scorecard/escalation.ts` + `.check.ts` | Create | Pure `riskLevel(item, now, holidays)` + `shouldAlert(old, new)`. |
| `src/lib/notifications/index.ts` | Modify | `{ push?: boolean }` option. |
| `src/lib/zoho/index.ts` | Modify | Env flag for Cliq. |
| `env.example` | Modify | `CLIQ_NOTIFICATIONS_ENABLED`, `PERFORMANCE_LEADERSHIP_PROFILE_IDS`. |
| `src/types/database.ts` | Modify | Columns. |

## Acceptance Criteria

- [ ] A1 (pre-merge) `npx tsx src/lib/scorecard/escalation.check.ts`:
  - The ladder thresholds across a weekend and a holiday.
  - Stale after exactly 2 business days.
  - all_hands at 2 wall-clock hours on a Saturday night.
  - `shouldAlert` only on raise.
- [ ] A2 (post-deploy, staging) running the route twice in a row sends alerts only on the first run.
- [ ] A3 (post-deploy) a test-project task at `critical` alerts Test Users in-app only; no Cliq call (log shows the flag path skipped).
- [ ] A4 (post-deploy) with `CLIQ_NOTIFICATIONS_ENABLED` unset, nothing posts to Cliq (no-regression for existing callers).
- [ ] A5 (post-deploy) `select jobname, schedule from cron.job where jobname like 'performance-escalation%'` → 2 rows; route rejects calls without the secret or a session (401).
- [ ] A6 (pre-merge) `npx tsc --noEmit` clean; existing `createNotification` callers unchanged.

## Coordination

- Reads 511, 512, 513, 519 helpers. 460 (Planned) also touches Cliq (DMs): coordinate on `src/lib/zoho/index.ts`; land either order.
- 526 shows `risk_level`.

## Open Decisions

- **O1 NON-BLOCKING: programme deliverables.** They are on-time items, but the spec gives risk columns to tasks and tickets only. Default: not escalated in this task (each deliverable's work lives in tasks). Add later if wanted.
- **O2 ACCEPTED, with a condition:** leadership = an env list of profile ids. Confirm Jun's profile id with the user (name ↔ id) before setting `PERFORMANCE_LEADERSHIP_PROFILE_IDS`.
- **O3 ACCEPTED:** the env flag is global and also re-enables the reply and onboarding posts. This task adds the flag but never sets it; turning it on stays on the user's setup list (S3).

## Operator Steps

1. Apply the migration (creates the jobs; Vault secrets `app_base_url` and `cron_secret_key` already exist from migration 171).
2. Set `PERFORMANCE_LEADERSHIP_PROFILE_IDS` in Vercel after verifying the profile id(s).
3. S3 (later): set the Cliq webhook env vars and `CLIQ_NOTIFICATIONS_ENABLED=true` when the channel exists.
