# 521: Team Performance overview with the live monitor

**Created:** 2026-12-03
**Priority:** HIGH (Sprint 1, Dec 14–18; live before 2027)
**Type:** feature (UI)
**Owner:** UI/UX Expert · reviewed by Orchestrator
**Depends on:** 515 (prototype approved, monitor rules in DESIGN.md), 519 (live score API), 520 (nav permission), 529 (daily snapshot for "since yesterday")
**Status:** DRAFT. **API confirmed by Backend 2026-12-03** (docs 518/519/512/523/524/525/529); differences folded in below. No code until approved.

---

## Overview

The Team Performance landing page: the live bedside monitor (today's quarter-to-date team score), the six measure channels, what changed since yesterday, and two attention lists. It tracks the team, never individuals. It shows no payout, pool or peso text (D8).

Source of truth for the monitor: `_docs/plan/team-performance-vital-signs-monitor.md` (accepted 2026-12-03); DESIGN.md once 515 lands. Prototype: artifact `ca6aba9a…`, version 1796288158-9c6b.

## Requirements

1. **Route:** `/performance` in the `(hub)` group (`src/app/(hub)/performance/page.tsx`), a Server Component that checks `can("nav.team_performance")` (520) and renders the client monitor. Add `PERFORMANCE: "/performance"` to `V2_ROUTES` (`src/config/constants.ts`). The sidebar link and its sub-links (Escalations, Exceptions, Spot-checks, Improvements, Quarter history) go behind the same key in `v2-hub-sidebar.tsx`.
2. **Monitor** (`src/app/(hub)/performance/_components/vital-signs-monitor.tsx`, client): canvas plus `requestAnimationFrame`, exactly per the plan doc:
   - **Motion:** write head, a fading trace, R-peak height = score on a 60–100 axis, tempo by state (66/78/92/108 bpm).
   - **Pause:** stops all motion; data keeps refreshing. With reduced motion: a static trace, no head, no pause button.
   - **Loop control:** the loop stops when the tab is hidden, when the monitor is off-screen, and on unmount. The canvas is scaled for DPR and the grid layer is redrawn on resize.
   - **Data states:** loading, stale (over 15 minutes old, or a fetch error, gives a grey flat trace and Retry), and no data yet.
   - **Accessibility:** the canvas is `role="img"`, with a label that updates only when the data changes.
   - **Size:** height `clamp(300px, 50vh, 480px)`, 220px under 560px wide.
   The page has one dark panel. Page-scoped, so it stays in the page folder (CLAUDE.md).
3. **Readout:**
   - "Today · Q1 2027 score to date", with a live dot.
   - Score and state chip (icon + word).
   - Help line.
   - "Up/Down N since yesterday", "No change since yesterday", or "New quarter".
   - "Updated HH:MM · recalculates every 5 minutes". HH:MM comes from `computed_at`.
   - Quarter-end line: "Quarter 1 ends Wed, Mar 31 · N days left", or "Provisional until <date>", or "Final score".
4. **Six channels:** tiles linking to `/performance/[measure]` (526). Each shows the value, points out of the weight, Full/Short/Low and a meter. A measure with nothing to count shows "Nothing due" and full points (D7). A measure with `unavailable: true` (its migration isn't applied yet) shows a neutral "Not available yet" tile: no value, no points, no Full/Short/Low, a grey meter. It is never shown as "Nothing due" or full points, and the measures table row says the same.
5. **Needs attention** (`SectionCard`): the top 4 escalations (Critical, Overdue, High risk, Stale), each with its level pill, title, ID in mono, project and due date. Trailing link: "All escalations". Empty state: icon + "Nothing needs attention. Every item is on track."
6. **Waiting on a decision** (`SectionCard`), each line linking to its page:
   - deadline changes to approve (count, and how many were logged after the deadline);
   - client outcomes not recorded;
   - this month's spot-check (reviewed of total, due date);
   - improvements verified this quarter.
7. **Six measures table:** measure, target, result, points bar, earned, plus a team score row. Each row links to its measure page and opens with Enter or Space.
8. **Refresh:** fetch every 5 minutes, only while the tab is visible. Also refetch when the tab becomes visible again if the data is older than 5 minutes.
9. **Test data:** the API excludes it for everyone (CLAUDE.md). The page does no filtering of its own.
10. **Trial period (R18):** before 2027-01-01 the API returns `quarter.phase = "trial"` covering December 2026. The readout label reads "Today · Trial · December 2026", with a neutral "Trial" pill next to the state chip and the help line "Practice run on December's work. It doesn't count toward any quarter." The quarter-end line reads "Trial ends Thu, Dec 31 · N days left". On 2027-01-01 the page switches to Q1 2027 and the change line reads "New quarter". No trial data shows anywhere else (530 excludes it).
11. **Styling:** live Hub shell. Slate-50 page, white `rounded-xl` `SectionCard`s with 13px semibold headers, Inter / Space Grotesk / JetBrains Mono. Tailwind classes only. Canvas colours are constants in the monitor file. No orange CTA on this page.

## API (confirmed by Backend)

```jsonc
// GET /api/performance/overview  → 200, cached ~5 min server-side
{ "computed_at": "2027-02-08T02:05:00Z",
  "quarter": { "key": "2027-Q1", "label": "Q1 2027", "ends_on": "2027-03-31", "week": 6, "weeks": 13,
               "days_left": 51, "phase": "trial" | "in_progress" | "provisional" | "final", "provisional_until": null },
  "score": 93.6, "state": "stable" | "watch" | "risk" | "below",
  "delta": 0.4 | null,            // null on the quarter's first day → "New quarter"
  "measures": [ { "key": "ontime", "name": "On-time delivery", "weight": 30, "points": 26.7,
                  "numerator": 16, "denominator": 20, "target": 0.9, "nothing_due": false, "unavailable": false } ],
  "attention": [ { "level": "critical" | "overdue" | "high_risk" | "stale", "type": "task" | "deliverable" | "ticket",
                   "id": "uuid", "display_id": "TSK-1187", "title": "…", "project": "…", "due": "2027-02-09", "href": "/…" } ],
  "decisions": { "exceptions_pending": 3, "exceptions_late": 1, "outcomes_missing": 5,
                 "spot_check": { "month": "2027-02", "reviewed": 4, "total": 10, "due_on": "2027-02-12" },
                 "improvements": { "verified": 3, "live": 1 } } }
```

`score` is rounded once (R4); `state` is computed from the displayed score.

## Reuse

- `SectionCard` and `Chip` from `dashboard/_components/dashboard-shared.tsx`.
- Hand-rolled `rounded-full` pills (CLAUDE.md).
- lucide icons.
- No Recharts: the monitor is canvas, the points bars are divs.

## Out of Scope

Measure, escalation, exception pages (526); spot-checks (527); improvements and quarter history (530); any payout text.

## Acceptance Criteria

1. `/performance` renders for roles with `nav.team_performance`. Without the key, the sidebar link is hidden and the URL redirects to the dashboard.
2. The monitor matches the plan doc in all four states and three data states (loading, stale, no data). The tempo and colour change with the state word.
3. Pause stops the head, glow and live dot; the data still refreshes while paused. With reduced motion there's a static trace and no pause button.
4. No rAF runs while the tab is hidden or the monitor is off-screen (checked in DevTools Performance). The loop is cancelled on navigation away.
5. "Updated HH:MM" shows the server `computed_at`. With the API stopped for over 15 minutes, the trace goes grey and flat with Retry.
6. The delta line shows Up/Down/No change, and "New quarter" on day 1.
7. Every channel and table row links to its measure page; keyboard works.
8. The empty states for both lists show icon + one line.
9. 390px: readout first, trace 220px, tiles in 2 columns, nothing overflows. 1440px matches the prototype.
10. `grep -riE "payout|pool|₱|peso" src/app/(hub)/performance` → nothing.
11. Before Jan 1 the page shows "Trial · December 2026" with the Trial pill and help line. With the clock set to 2027-01-01 it shows Q1 2027 and "New quarter".
12. A measure with `unavailable: true` shows "Not available yet" on its tile and table row, with no points.
13. Screen readers: the canvas label reads score, state, change and update time, and doesn't re-announce every frame.

## Verification

`npx tsc --noEmit`; browser at 1440 and 390 (light), reduced-motion emulation, a throttled tab for the visibility check; QA 531 hand count against the overview on December data.
