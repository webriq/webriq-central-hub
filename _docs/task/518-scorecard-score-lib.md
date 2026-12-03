# 518: Scorecard score library (pure formulas, team score, band)

**Created:** 2026-12-03
**Priority:** HIGH (Sprint 1, Dec 14–18; G2 Dec 18)
**Type:** feature (pure library, no migration)
**Recommended Tier:** fast
**Status:** Planned (planning only; no code until the user approves implementation)

Part of Team Performance (spec `1796290148-6849`, Scoring section; sprint plan `1796290146-5ad9`).

---

## Overview

One pure module turns each measure's counts into points and the six points into the team score. No database or I/O, so the deck examples and QA's fixtures can check it directly. Every loader (519, 523, 525, 529) and the overview API call it, so the maths lives in exactly one place.

## Requirements

- [ ] `src/lib/scorecard/score.ts`:
  - `MEASURES`: key (`ontime | sla | firstpass | rework | process | improve`, the same keys as `MeasureKey` in `_docs/testing/516-score-fixtures.ts`), weight (30/20/20/10/10/10), target.
  - `points(measure, good, total)`:
    - on-time: `30 × min(1, good ÷ (0.90 × total))`
    - SLA: `20 × min(1, good ÷ (0.95 × total))`
    - first-pass: `20 × min(1, good ÷ (0.90 × total))`
    - rework (inverse: `good` = reworked, `total` = submitted): `10 × min(1, (0.10 × total) ÷ reworked)`; reworked = 0 → 10
    - process: `10 × min(1, passed ÷ (0.90 × sampled))`
    - improvements: `10 × min(1, verified ÷ 3)`
  - D7: `total = 0` gives full points and `nothingDue: true`. Improvements are the exception: no denominator, so 0 verified = 0 points (the target is 3 a quarter, not "nothing due").
  - `teamScore(points[])`: add the six values **unrounded**, then round once to one decimal (R4).
  - `isBelow70(displayedScore)` decides on the displayed score: 69.98 shows 70.0, which is not below 70 (R4).
  - `stateOf(displayedScore)` → `"stable"` (≥ 90), `"watch"` (80–89.9), `"risk"` (70–79.9), `"below"` (< 70). These are the state names in UI/UX's 521 API (`state`).
  - `periodFor(now: Date)` → `{ kind: 'none' | 'trial' | 'quarter', key, label, start, end }`, with Asia/Manila boundaries (R18).
    - Before 2026-12-01 Manila: `none`.
    - December 2026: `trial`, key `2026-12-trial`, label "Trial · December 2026". The trial counts only items due in December, Manila.
    - From 2027-01-01 Manila: the calendar quarter (`2027-Q1`, "Q1 2027"). Q4 2026 is never a scored quarter.
    - 519 and the overview call it with `new Date()`. There is no runtime clock override; QA tests the switch through this function.
  - `quarterPhase(period, now, holidays)` → `trial | in_progress | provisional | final`, plus `provisional_until` (D15: 5 business days after the quarter end), and `week` / `weeks` / `days_left` for the 521 readout. Shared with 529.
  - `displayPoints(n)` rounds to one decimal, for the UI only; never feed it back into `teamScore`.
- [ ] D8: no payout, pool or peso function, constant or text anywhere in the module.
- [ ] `src/lib/scorecard/score.check.ts` (run with `npx tsx`) asserts every row of `POINTS_FIXTURES`, `BELOW_70_FIXTURES` and `TOTAL_FIXTURES` from `_docs/testing/516-score-fixtures.ts`, and `periodFor()` at the Orchestrator's boundaries:
  - `2026-11-30T15:59Z` → `none`
  - `2026-12-31T15:55Z` → `trial`
  - `2026-12-31T16:05Z` → `2027-Q1`
  - `2027-03-31T15:59Z` → `2027-Q1`
  - `2027-03-31T16:00Z` → `2027-Q2`

  It also asserts `quarterPhase` against QA's `QUARTER_PHASE_FIXTURES` (no holidays: provisional to Apr 7 15:59Z, final from 16:00Z; with Apr 1–2 as holidays: provisional to Apr 9), `PERIOD_FIXTURES` (including `before-trial` → `none`). Per-measure points are compared after `displayPoints` (the deck shows one decimal); team totals are compared exactly.

## Out of Scope / Must-Not-Change

- Loaders and data access (519, 523, 525, 529). UI (521).
- Any payout maths (D8).

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `src/lib/scorecard/score.ts` | Create | Formulas, team score, band. |
| `src/lib/scorecard/score.check.ts` | Create | Fixture assertions. |

## Acceptance Criteria

- [ ] A1 (pre-merge) `npx tsx src/lib/scorecard/score.check.ts` passes every fixture in `POINTS_FIXTURES`, `BELOW_70_FIXTURES`, `TOTAL_FIXTURES`. That covers the deck's 26.7, 8 / 6.7 / 5, and 93.7.
- [ ] A2 (pre-merge) `grep -rniE "peso|payout|pool|₱" src/lib/scorecard` → nothing.
- [ ] A3 (pre-merge) `npx tsc --noEmit` clean.

## Coordination

- Feeds 519 (overview API), 523, 525, 529. No file overlap with any open task.

## Open Decisions

- **O1 NON-BLOCKING: improvements with 0 verified.** Default: 0 points, not "nothing due" (D7 needs a denominator; the target is a fixed 3). Confirm.

## Operator Steps

None: merge is enough.
