# Team Performance Sprint Plan

# Team Performance: live in production before 2027

The whole feature ships in December so Q1 2027 is scored from January 1. The capture layer goes first (by Dec 11) because the records the score reads only exist from the day it goes live; scoring, pages and escalation follow, and a December dry run in production proves the numbers before the break.

Sprint plan and TODOs · Owners are the three live agent sessions; the Orchestrator verifies every gate · Planned December 3, 2026 · Decisions D1–D15 and rules R1–R20 signed off December 3 (see the spec)

BackendUI/UXQAOrchestrator gateGrey: holidays (Dec 24–25, Dec 30–Jan 1) · Live by Tue, Dec 29

**Working rules for every session**

-   Plan before code: each task gets a `_docs/task/NNN-*.md` doc and a TASKS.md row; the Orchestrator approves the doc before implementation starts.
-   Follow CLAUDE.md: pnpm only, no git commands, `excludingChecklist()` on task counts, `loadTestScope()` on every scorecard read, 1000-row pagination, new migrations degrade on `42703`, crons read secrets from Vault.
-   Ponytail rules apply: reuse `status-report.ts`, `dashboard-shared.tsx`, the notifications lib and `sendCliqNotification()` before writing anything new.
-   "Done" means: `npx tsc --noEmit` clean, the task's `.check.ts` passes with `npx tsx`, QA has signed the acceptance criteria, and the Orchestrator has reviewed the diff.

    

## Sprint 0 · Capture layer

Dec 4 – Dec 11, 2026 · The records the score reads only exist from the day this goes live.

| ID | Owner | Task | Depends on | Done when |
| --- | --- | --- | --- | --- |
| G0 | Orchestrator | Decisions D1–D15 and rule details R1–R20 signed off (done Dec 3, recorded in the spec) | — | Every decision and rule has an answer in the spec |
| 510 | Orchestrator | Umbrella task doc from the spec; split into the task docs below | G0 | Docs 511–533 exist with acceptance criteria and TASKS.md rows |
| 511 | Backend | status\_events + triggers on tasks (incl. checklist rows and subtasks), inbox, tickets, project\_phases, project\_deliverables; on-hold reason and note carried; stamp tasks.completed\_on on close, clear on reopen | 510 | Every status change writes one row with actor and time; on-time can read each item's first completion |
| 512 | Backend | baseline\_due\_date (set once) on tasks, tickets, phases, programme deliverables; deadline\_changes log; set\_due\_date RPC with reason (422 date\_change\_required on a later or cleared date); approval by a PM who isn't the project owner, or an admin (D5); MCP update\_task gated | 510 | Changing a due date always writes a log row; the original date never changes; the owner and the recorder can't approve |
| 513 | Backend | sla\_policies (D3 targets, 7:00–19:00 Mon–Fri window, business-day units), severity mapping (D9), first\_response\_at stamped by the first public staff reply in the Hub Desk; Desk poll and import stop writing it | 510 | A Hub reply sets first\_response\_at once; every open ticket resolves to a policy |
| 532 | Backend | Programme: phase and deliverable original dates fixed at kickoff confirmation, running programmes back-filled (R2); apply\_programme\_dates RPC shared by kickoff and deliverable schedule, one reason per change (D14) | 512, 429 (B9) | A kickoff edit moving N items writes N log rows with the same reason in one transaction |
| 533 | Backend | On-hold reason (D12): inbox.hold\_reason, hold\_note, hold\_since; status route rejects On hold without a reason (422); only 'waiting on client' pauses SLA | 511, 513 | Cannot set On hold without a reason; the reason is recorded with the status change |
| 514 | UI/UX | Reason-for-date-change dialog everywhere a due date moves later or is cleared: task, ticket, phase, deliverable schedule, kickoff (R12, R13); On-hold reason prompt and "On hold, no reason" Inbox filter (533 UI) | 512, 532, 533 | No date moves later without a reason; moving earlier asks nothing; the owner sees why they can't approve |
| 515 | UI/UX | User approves the prototype (live monitor); monitor rules go from \_docs/plan/team-performance-vital-signs-monitor.md into DESIGN.md | G0 | Prototype approved; monitor states, motion and accessibility documented |
| 516 | QA | Test plan and fixtures for the whole feature (done in planning; kept in step with every change) | 510 | \_docs/testing plan covers all six measures, permissions, test data, escalation; fixtures type-check |
| 517 | QA | Capture layer walk-through on staging (W1–W8), then read-only production checks with the user's go-ahead, incl. the Desk poll cron check (W7) | 511–514, 532, 533 | Every event writes the expected row on staging and production |
| G1 | Orchestrator | Capture layer live in production (S1 migrations applied) | 511–517, 532, 533 | Production rows observed for each event type |

## Sprint 1 · Score, measures, overview

Dec 14 – Dec 18, 2026 · All six measures calculated; UI/UX lays out the inner pages against the agreed APIs meanwhile.

| ID | Owner | Task | Depends on | Done when |
| --- | --- | --- | --- | --- |
| 518 | Backend | src/lib/scorecard/score.ts (pure formulas, sum unrounded and round once, R4) + score.check.ts with the deck examples | G1 | 26.7, 28.3, 25, 8, 6.7, 5 and 93.7 reproduce exactly; no payout code |
| 519 | Backend | Measure loaders: on-time (tasks at the lowest dated level R17, programme deliverables, checklist on Phase 1's date, tickets D2; first completion R5) and SLA (slaDeadline with business time B(), pauses, reopen R9); live score with a 5-minute cache; test data excluded, paginated | 518 | Numbers match a hand count on staging; QA's on-time, subtask and SLA fixtures pass |
| 520 | Backend | Permission catalog: nav.team\_performance + view; seed migration (S7); sidebar link | G0 | Settings grid shows the new rows; developers see the page; approve stays with 512's rule |
| 523 | Backend | Client outcome recorded when work leaves for\_client\_approval (project PM, D5); first-pass and rework loaders (D4, R5) | G1 | Outcome required on that transition; loaders follow D4 |
| 525 | Backend | Spot-check tables, checklist template, monthly repeatable draw of 10 items or 10% (D6, R14); process loader (R7 unreviewed = fail, R8/R17 missing-date flags) | G1 | A draw for a month always returns the same sample |
| 529 | Backend | Improvements register; daily scorecard\_snapshots (00:05 Manila); quarter provisional for 5 business days after it ends, then frozen (D15) | 518 | "Since yesterday" reads yesterday's snapshot; a frozen quarter never changes |
| 521 | UI/UX | Overview: live bedside monitor (canvas, today's score, 5-minute refresh; "Trial · December 2026" until Jan 1, R18), six measure channels, change since yesterday, needs-attention list | 515, 519 | Matches the prototype; loading, stale, empty states; pause, reduced motion and 390px pass |
| 522 | QA | Scoring and loader fixtures (516) run against the lib and the API | 518, 519, 523, 525 | All fixtures green |
| G2 | Orchestrator | Score lib, all loaders and the overview verified on staging | 518–523, 525, 529 | Reviewed diffs and QA report |

## Sprint 2 · Escalation and inner pages

Dec 21 – Dec 23, 2026 · Everything verified on staging before the Christmas break (Dec 24–25).

| ID | Owner | Task | Depends on | Done when |
| --- | --- | --- | --- | --- |
| 524 | Backend | Escalation cron (business days, hr\_holidays): 2 days left High risk, 1 day Critical, overdue digest, stale after 2 business days (D10), Critical-ticket all-hands after 2 real hours (R10); in-app now, Cliq behind its flag; test projects to Test Users only (R15) | G1 | Alert timings match the ladder; one alert per new level |
| 526 | UI/UX | Measure pages (tasks, deliverables and tickets labelled), Escalations, Exceptions approval (owner can't approve), risk chips in task and ticket lists (cut first if 523 or 524 slips), client-outcome prompt | 523, 524 | Every counted item visible with its outcome; approve/reject with inline errors |
| 527 | UI/UX | Spot-check review page (checklist per item, pass/fail, note) | 525 | A reviewer can complete a month's check |
| 530 | UI/UX | Improvements page, Quarter history (in progress, provisional, final; no payout anywhere), rules page linked to the wiki (S8) | 529 | Matches the prototype; no payout or peso text on any page |
| 528 | QA | Permissions, RLS and test-data matrix; escalation timing across weekends and holidays; notification dry run | 524–527, 530 | Matrix all green; alert timings match the ladder |
| G3 | Orchestrator | Every page and job verified on staging | 524–528, 530 | Reviewed diffs and QA report |

## Sprint 3 · Dry run and go-live

Dec 28 – Dec 29, 2026 · Rizal Day and New Year's Eve (Dec 30–31) stay free; Q1 starts Jan 1.

| ID | Owner | Task | Depends on | Done when |
| --- | --- | --- | --- | --- |
| 531 | QA | December trial dry run in production (R18): hand count vs dashboard for every measure on December data; accessibility and 390px pass | G3 | Differences explained or fixed; report in \_docs/testing |
| G4 | Orchestrator | Live in production before 2027: flags on, PMs briefed on recording outcomes and delays (S9), every held ticket has a reason (R3) | 531 | Q1 2027 is measured from Jan 1; sign-off in the umbrella task doc |

## How the Orchestrator verifies a task

**1\. Task doc review**

Matches the signed decisions and the spec; scope is the smallest complete change; names every caller, migration and permission it touches.

**2\. Diff review**

Run the code review at the end of each task. Check reuse of existing helpers, test-data exclusion, pagination, RLS helpers, LLM logging if any.

**3\. Evidence**

tsc output, check-script output, QA's report in `_docs/testing/`, screenshots for UI at 1440 and 390 wide.

**4\. Gate sign-off**

A gate passes only when every task in it is verified. Anything open becomes a named carry-over with an owner.

Companion artifacts: Feature spec and data audit, Analytics dashboard prototype. Nothing is implemented yet.
