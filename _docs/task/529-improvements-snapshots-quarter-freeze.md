# 529: Improvements register, daily score snapshots, quarter freeze (history)

**Created:** 2026-12-03
**Priority:** HIGH (Sprint 1, Dec 14–18; "since yesterday" needs the first snapshot)
**Type:** feature + migration (tables + pg_cron)
**Recommended Tier:** balanced
**Status:** Planned (planning only; no code until the user approves implementation)

Spec Measures: Verified improvements; D7, D8, D15; S2. Monitor contract: live score from 519, daily snapshot for "since yesterday", frozen quarter rows for history.

---

## Overview

This task covers three things:
1. **Improvements register.** Each entry moves proposed → live → verified. To be verified it needs:
   - a wiki link
   - evidence of use
   - before/after numbers
   - a verifier who isn't the submitter

   It counts in the quarter it is verified: `10 × min(1, verified ÷ 3)` (518).
2. **Daily snapshot.** At 00:05 Manila, store today's quarter-to-date numbers per measure plus the team score. The overview shows "Up/Down N since yesterday" from it.
3. **Quarter freeze (D15).** A quarter stays provisional for 5 business days after it ends; Q1 runs until Wed Apr 7, with holidays skipped. Then its numbers are frozen and never recomputed.
   - Deadline-change approvals made inside that window count.
   - Anything still pending at the freeze counts as not approved: the freeze simply computes at that moment.
   - No approval step and no approver column (D8 follow-up). No payout or peso values (D8).

## Requirements

- [ ] Migration, `improvements` table:
  - Columns: `id`, `title`, `description`, `status` (`proposed|live|verified`), `live_at`, `wiki_page_id` (FK `wiki_pages`), `evidence text`, `metric_before text`, `metric_after text`, `submitted_by`, `verified_by`, `verified_at`, `created_at`.
  - Check: when `status = 'verified'`, `wiki_page_id`, `evidence`, `metric_before`, `metric_after` and `verified_by` are all set, and `verified_by <> submitted_by`.
  - RLS: staff read and insert their own; status changes go through the API.
- [ ] Migration, `scorecard_snapshots` table:
  - Columns: `id`, `period_type` (`'day'|'quarter'`), `period date`, `quarter text` (e.g. `2027-Q1`), `measure text` (the six keys + `'team'`), `good numeric`, `total numeric`, `points numeric` (unrounded), `nothing_due bool`, `frozen bool`, `created_at`.
  - Unique `(period_type, period, measure)`.
  - RLS: staff read; writes only by the cron (adminClient).
- [ ] API (530's shape):
  - `GET /api/performance/improvements?quarter=`
  - `POST /api/performance/improvements` `{ title, description, wiki_page_id, status: 'proposed'|'live' }` (any staff; `submitted_by = me`)
  - `PATCH /api/performance/improvements/[id]` takes `{ status: 'live' }` (submitter or pm) or `{ verify: { evidence, metric_before, metric_after, wiki_page_id } }`.
    - Verify requires `can('performance.verify_improvement')` (520).
    - Errors: 403 `own_submission` when the caller is the submitter; 422 with field errors.
- [ ] Loader `src/lib/scorecard/measures/improve.ts` → `{ good: verified in quarter, total: 3 }` (O1 of 518: 0 verified = 0 points, not "nothing due").
- [ ] Cron `POST /api/cron/scorecard-snapshot`:
  - Accepts `x-cron-secret` or a staff session. pg_cron runs it at 00:05 Asia/Manila daily (16:05 UTC), Vault pattern from migration 171.
  - During the trial (R18), `day` rows are written with `quarter = '2026-12-trial'`, so December's "since yesterday" works; trial rows never become `quarter` rows.
  - Each run computes the current quarter through 519's `overview.ts` (bypassing the 5-minute cache) and upserts one `day` row per measure + `team` for the Manila date that just ended.
  - If today is the 5th business day after a quarter end (`loadHolidayDates`), it also writes that quarter's `quarter` rows with `frozen = true`. It never overwrites an existing frozen row.
  - Idempotent: re-running the same day upserts the same values.
- [ ] Overview reads (519):
  - `delta` = today's live team score − the latest earlier `day` row for `team` in the same period (`quarter` column); `null` on a period's first day.
  - A quarter with frozen rows is served from them.
- [ ] `GET /api/performance/quarters?year=2027` (530's shape) → `{ quarters: [{ key, label, ends_on, phase: 'in_progress'|'provisional'|'final'|'not_started', provisional_until, week, score, state, measures: [{ key, weight, points }] }] }`.
  - Final quarters come from frozen rows; the in-progress or provisional quarter comes from 519's live overview. The phase comes from 518's `quarterPhase`.
  - **R18:** the December 2026 trial is never returned, and no `quarter` rows are ever written for it or for Q4 2026.
  - Guarded by `nav.team_performance`.

## Out of Scope / Must-Not-Change

- Improvements page, quarter history page (530, UI/UX). Wiki page creation (S8).
- Any payout/pool/peso value (D8). Any approval or "finalise" step (raise as a decision if wanted).

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `supabase/migrations/NNN_improvements_snapshots.sql` | Create | Two tables, RLS, pg_cron job. |
| `src/app/api/performance/improvements/route.ts`, `[id]/route.ts` | Create | Register API (verify is a PATCH payload). |
| `src/app/api/performance/quarters/route.ts` | Create | History. |
| `src/app/api/cron/scorecard-snapshot/route.ts` | Create | Daily + freeze. |
| `src/lib/scorecard/measures/improve.ts`, `src/lib/scorecard/quarter.ts` + `.check.ts` | Create | Loader; pure `quarterOf()`, `freezeDate(quarter, holidays)`. |
| `src/types/database.ts` | Modify | Types. |

## Acceptance Criteria

- [ ] A1 (pre-merge) `npx tsx src/lib/scorecard/quarter.check.ts`:
  - `freezeDate` asserted through QA's `QUARTER_PHASE_FIXTURES`: `2027-Q1` freezes after Apr 7 with no holidays in Apr 1–7 (D15's date), and after Apr 9 when Apr 1–2 are holidays.
  - `quarterOf` at Manila midnight boundaries.
- [ ] A2 (pre-merge, PGlite) verifying with a missing field or by the submitter fails the check constraint.
- [ ] A3 (post-deploy) `PATCH …/[id] {verify}` by the submitter → 403 `own_submission`; by a developer without the permission → 403; by another pm with all fields → 200.
- [ ] A4 (post-deploy, staging) running the snapshot cron twice on one day leaves one row per measure; a frozen quarter row is unchanged by later runs.
- [ ] A5 (post-deploy) the day after the first run, the overview's `delta` is a number (not null).
- [ ] A6 (pre-merge) `grep -rniE "peso|payout|pool|₱" src/lib/scorecard src/app/api/performance` → nothing; `npx tsc --noEmit` clean.

## Coordination

- Depends on 519 (`overview.ts`), 518, 520. 530 (UI/UX) builds the pages.

## Open Decisions

- **O1 RESOLVED (D15):** Q1 ends Wed Mar 31; its 5 business days are Apr 1, 2, 5, 6, 7, so it freezes after Apr 7 with no holidays needed. Only a holiday entered for Apr 1–7 would push it later.
- **O2 NON-BLOCKING: snapshot for a measure that's unavailable.** Default: store nothing for that measure that day; the monitor shows no change for it.

## Operator Steps

1. Apply the migration (creates the job).
2. Before Q1 ends, check `hr_holidays` for Apr 1–7, 2027: any row there moves the freeze date.
