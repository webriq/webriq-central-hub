# 524: Escalation cron: risk levels, alerts, all-hands (in-app + email, assignable recipients)

**Created:** 2026-12-03
**Priority:** HIGH (Sprint 2, Dec 21–23; G3 Dec 23)
**Type:** feature + migration (columns + pg_cron)
**Recommended Tier:** balanced
**Status:** Planned (planning only; no code until the user approves implementation)

Spec Escalation ladder; D10, R10, R15; S2, S3, S4.

> **Revision 2026-12-04 (Allen, via the manager): channels and recipients changed. This overrides the Cliq, leadership and fixed-recipient parts below.**
> - **Channels: in-app notification + email only. No Cliq in this task.** In-app = `createNotification()` (which also sends web push to subscribed devices, as today; `stale` keeps the `{ push: false }` option). Email = the existing mailer (`src/lib/email/mailer.ts`), one email per recipient per run (the overdue digest stays one email per day).
> - **Recipients are assignable per level in Settings**, not hard-coded. New table `escalation_rules` (seeded in this task's migration):
>   - `level` (stale / high_risk / critical / overdue / all_hands), `recipient_roles text[]` (`assignees`, `project_owner_pm`, `assigned_pm`, `all_pm`, `all_developers`), `recipient_profile_ids uuid[]` (named people), `channels text[]` (`in_app`, `email`), `is_active`.
>   - Admin/super_admin edit it in Settings (a small grid; reuse the 508 permissions-grid pattern). Read with the route on every run (adminClient, cron service read).
>   - **Default seed (Allen):** every level → the item's assigned PM(s) + assigned developer(s), channels in-app + email. `all_hands` default adds all PMs. No "leadership" env list; anyone extra (e.g. Jun) is added as a named person in Settings.
> - **Dropped from this task:** `CLIQ_NOTIFICATIONS_ENABLED` env flag, `sendCliqNotification` calls, `PERFORMANCE_LEADERSHIP_PROFILE_IDS`, O2/O3, Operator steps 2–3, A4. Cliq stays as it is today (off); 460 owns Cliq.
> - **Day-one flood guard (F1):** 1,174 tasks already show as overdue. Only escalate items whose committed date is on/after the go-live date (decision open; see `_docs/plan/task-automation-and-jev-ai-2026-12-04.md` §5a.2).
> - Test data (R15) unchanged: test-project items notify Test Users in-app only, never email others.
> - Plan context: `_docs/plan/task-automation-and-jev-ai-2026-12-04.md` (sections 1, 2a, 5a).

---

## Overview

The ladder is computed by one cron route. It sets a separate **risk level** (it never touches the priority a person set) and alerts once per new raise.

| Level | Trigger | Told (default seed, editable in Settings) | Channel (default) |
|-------|---------|------|---------|
| `stale` | in progress, no time log, comment or status change for **2 business days** (D10) | assigned developer(s) + assigned PM(s) | in-app (no push) + email |
| `high_risk` | ≤ 2 business days to due date, not yet `ready_for_qa` / `for_client_approval` / closed | assigned developer(s) + assigned PM(s) | in-app + email |
| `critical` | ≤ 1 business day to due date (same exclusions) | assigned developer(s) + assigned PM(s) | in-app + email |
| `overdue` | past the committed date, no excused extension | assigned developer(s) + assigned PM(s); daily digest until closed | in-app + email (one digest/day) |
| `all_hands` | inbox ticket, priority `critical`, unresolved **2 wall-clock hours** after creation, any time of day (R10) | assigned developer(s) + all PMs | in-app + email |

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
  - ~~Cliq env flag + `sendCliqNotification`~~ — dropped 2026-12-04. Email via the existing mailer instead, per `escalation_rules.channels`.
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
| `supabase/migrations/NNN_escalation.sql` | Create | Columns + `escalation_rules` table (seeded defaults, RLS admin write) + two pg_cron jobs (Vault). |
| `src/app/api/cron/performance-escalation/route.ts` | Create | Ladder, alerts, digest. |
| `src/app/api/performance/escalations/route.ts` | Create | 526 list. |
| `src/lib/scorecard/escalation.ts` + `.check.ts` | Create | Pure `riskLevel(item, now, holidays)` + `shouldAlert(old, new)`. |
| `src/lib/notifications/index.ts` | Modify | `{ push?: boolean }` option. |
| `src/lib/escalation/rules.ts` | Create | Load `escalation_rules`, resolve roles → profile ids per item, channel fan-out (in-app / email). |
| `src/app/api/v2/settings/escalation-rules/route.ts` + Settings grid | Create | Admin edit of recipients/channels per level. |
| `src/lib/email/escalation-email.ts` | Create | Email template (item list, links) using the existing mailer. |
| `src/types/database.ts` | Modify | Columns. |

## Acceptance Criteria

- [ ] A1 (pre-merge) `npx tsx src/lib/scorecard/escalation.check.ts`:
  - The ladder thresholds across a weekend and a holiday.
  - Stale after exactly 2 business days.
  - all_hands at 2 wall-clock hours on a Saturday night.
  - `shouldAlert` only on raise.
- [ ] A2 (post-deploy, staging) running the route twice in a row sends alerts only on the first run.
- [ ] A3 (post-deploy) a test-project task at `critical` alerts Test Users in-app only; no Cliq call (log shows the flag path skipped).
- [ ] A4 (post-deploy) recipients follow `escalation_rules`: changing a level's roles/people/channels in Settings changes who gets the next raise (in-app and/or email); no Cliq call anywhere.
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
2. ~~Leadership env list~~ — dropped; extra people are added per level in Settings.
3. ~~S3 Cliq~~ — dropped 2026-12-04. Review the seeded `escalation_rules` defaults in Settings after the migration.
