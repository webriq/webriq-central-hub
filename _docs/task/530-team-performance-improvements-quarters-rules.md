# 530: Improvements page, Quarter history, rules page

**Created:** 2026-12-03
**Priority:** HIGH (laid out in Sprint 1, finished in Sprint 2 by Dec 23)
**Type:** feature (UI)
**Owner:** UI/UX Expert · reviewed by Orchestrator
**Depends on:** 529 (improvements register API, daily snapshots, quarter phases per D15), 521 (shell, nav)
**Status:** DRAFT. **API confirmed by Backend 2026-12-03** (docs 518/519/512/523/524/525/529); differences folded in below. No code until approved.

---

## Overview

Three pages:
- **Improvements:** the register behind "Verified improvements", 10 points, target 3 a quarter.
- **Quarter history:** each quarter's team score and six measure points; in progress, then provisional for 5 business days, then final (D15).
- **Rules:** a short "How the team score works" page that links to the wiki page (S8).

No payout, pool or peso text anywhere (D8). Quarter history has no approve button and no CTA.

## Requirements

### Improvements: `/performance/improvements`

1. **Header:** "N of 3 verified this quarter", with the definition: "Verified means live, used in real work, documented in the wiki, with a measured benefit, checked by someone who didn't submit it."
2. **Table:** improvement, status pill (Proposed · Live · Verified), evidence of use, measured benefit (before → after), wiki doc link, submitted by, verified by, action. Names are shown as attribution only. Nothing counts or ranks per person.
3. **"Add improvement"** (blue, the page's primary action; not orange) opens a small form: title, description, wiki page (Hub wiki picker), status Proposed or Live. Controlled `useState` + inline `fetch` + inline errors (CLAUDE.md).
4. **"Mark live"** on Proposed rows, and **"Verify"** on Live rows. Verify asks for evidence of use, metric before, metric after and the wiki page (required), and is hidden for the submitter, with "You submitted this, so someone else verifies it." The server enforces the same rule (locked rule) and returns 403 inline.
5. **Counting:** an improvement counts in the quarter it's verified. Rows verified in earlier quarters sit under a collapsed "Earlier quarters" group.
6. **Empty state:** an icon, "No improvements yet this quarter.", and "Add improvement".

### Quarter history: `/performance/quarters` (spec route)

7. **Chart:** one bar per quarter of the year on a 0–100 axis, with labelled lines "Minimum 70" and "Target 90" (bar length is honest, Q-1 fix). Unstarted quarters show "Not started" and no bar. A provisional quarter's bar has a dashed top edge and the label "Provisional", so it isn't shown by colour alone. Recharts via `next/dynamic` (`ssr: false`), or plain divs as in the prototype (recommended: divs, it's 4 bars).
8. **Table, one row per quarter:** quarter + "Ends <weekday, date>", the six measure points out of each weight, team score, state chip. Row states:
   - **In progress · week n of 13:** score marked "to date".
   - **Provisional until <date>:** warn pill with a clock icon, and the help line "Exceptions approved before <date> still count."
   - **Final:** neutral pill, with the help line "Exceptions still pending at <date> were counted as not approved."
   - **Not started:** dashes.
8a. **Trial excluded (R18):** the December 2026 trial never appears in Quarter history; the API doesn't return it, and the UI ignores any `phase = "trial"` row as a guard. Before Jan 1 the page shows Q1–Q4 2027 as "Not started", with the line "December 2026 is a trial run; see the overview." The Improvements header counts only improvements verified in 2027 quarters.
9. **Freeze:** a final row never changes. The API serves the frozen snapshot, and the UI shows exactly what it returns.
10. **Under 560px:** the table stacks as cards (prototype pattern).

### Rules page: `/performance/rules`

11. **One page** with one section per measure: what counts, what's not held against us, an example (the same copy constants as 526), how points are calculated in words, the 70 minimum and 90 target, and how exceptions and holds work. It links to the wiki page "How the team score works" (S8). The page copy is in the Hub; the wiki holds the long version.
12. **Linked** from the overview header ("How the score works") and from each measure page.

## API (proposal for 529)

```jsonc
// GET /api/performance/improvements?quarter=2027-Q1
// POST /api/performance/improvements { "title", "description", "wiki_page_id", "status": "proposed" | "live" }
// PATCH /api/performance/improvements/[id] { "status": "live" } | { "verify": { "evidence", "metric_before", "metric_after", "wiki_page_id" } }
//   403 { "error": "own_submission" } · 422 { "errors": { "<field>": "<message>" } }, each shown under its field
// GET /api/performance/quarters?year=2027
{ "quarters": [ { "key": "2027-Q1", "label": "Q1 2027", "ends_on": "2027-03-31",
                  "phase": "in_progress" | "provisional" | "final" | "not_started",
                  "provisional_until": "2027-04-07" | null, "week": 6,
                  "score": 93.6 | null, "state": "stable" | "watch" | "risk" | "below" | null,
                  "measures": [ { "key": "ontime", "weight": 30, "points": 26.7 } ] } ] }
```

## Reuse

- `SectionCard`.
- Hand-rolled pills.
- The existing wiki page picker. Before implementing: `grep -rn "wiki_pages" src/components src/app/(hub)/wiki --include='*.tsx' | grep -i pick`. If there's none, use a plain search select against `/api/wiki/pages`.
- `next/dynamic` Recharts only if bars move to Recharts.

## Out of Scope

Scoring maths and snapshots (518/529); editing the wiki page itself (S8 content).

## Acceptance Criteria

1. Improvements:
   - Add, mark live and verify work.
   - The submitter never sees Verify and gets 403 inline if forced.
   - The verify fields are required.
   - The count in the header matches the verified rows this quarter.
2. Quarter history shows each phase correctly. A provisional row's chip, dashed bar and help line show; a final row reads exactly the frozen numbers; an unstarted quarter shows "Not started".
3. The bars are on a 0–100 axis with labelled 70/90 lines; the chart has a text alternative.
3a. Before 2027-01-01 Quarter history shows no December/trial row and the trial note; a trial row in the API response is not rendered.
4. The rules page covers all six measures and links to the wiki page; it's linked from the overview and each measure page.
5. No CTA on Quarter history. Blue "Add improvement" is the only primary action on Improvements. No orange anywhere on these pages.
6. `grep -riE "payout|pool|₱|peso" src/app/(hub)/performance` → nothing.
7. 390px: stacked tables, no overflow; keyboard works throughout.

## Verification

`npx tsc --noEmit`; browser at 1440 and 390; a staging quarter forced into provisional and final states (529 fixture) to check the three row states.
