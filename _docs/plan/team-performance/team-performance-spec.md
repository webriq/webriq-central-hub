# Team Performance Spec

# Team Performance dashboard: the Hub cannot yet score any of the six incentive measures on its own

The 2027 plan pays a quarterly team pool on six measures. The Hub already holds most of the raw records (projects, phases, tasks, tickets, time logs, delay notes), but it does not record _when_ things changed, _why_ a date moved, or _whether the client accepted_ the work. Those three gaps block four measures outright, and two more (process compliance and improvements) have no data source at all. Measurement starts **January 1, 2027**, so the data-capture pieces must ship before then or Q1 cannot be scored fairly.

Feature spec and audit · Prepared by the Orchestrator session, December 3, 2026 · Sources: incentive plan deck (slides 6–9, 13–15, 17), meeting notes "WEBRIQ HUB", leadership brief, codebase at commit 7e491e9 · Decisions signed December 3 · Ships before January 1, 2027 (see the sprint plan)

**The short version**

-   **The whole feature ships before 2027.** The capture layer (status-change log, deadline-change log with reasons, completion times, SLA policy, on-hold reasons) goes live first, by Dec 11, because nothing from January can be scored after the fact. Scoring, pages and escalation follow; a December dry run proves the numbers by Dec 29.
-   **Decided (Dec 3):** all fifteen decisions are resolved, see [Decisions](#decisions). The narrower rule questions are resolved too (R1–R20).
-   **Two measures need new manual workflows:** the monthly process spot-check and the improvements register. They have no data source to pull from.
-   **The dashboard tracks the team, not individuals** (deck slide 17). No per-person scores or leaderboards anywhere in the design.
-   No new agent session is needed: Senior Backend Dev, UI/UX Expert and QA Specialist cover the work; the Orchestrator reviews each gate. See the sprint plan artifact.

## How the score is calculated

Each measure earns up to its weight in points. The formulas below reproduce every worked example in the deck (checked against slides 7, 8, 9 and 10).

| Measure | Weight | Target | Points formula | Deck check |
| --- | --- | --- | --- | --- |
| On-time delivery | 30 | 90% on time | `30 × min(1, on_time ÷ (0.90 × total))` | 16 of 20 → 16 ÷ 18 → 26.7 ✓ |
| SLA compliance | 20 | 95% | `20 × min(1, met ÷ (0.95 × total))` | Hit target → 20 ✓ |
| First-pass acceptance | 20 | 90% | `20 × min(1, accepted ÷ (0.90 × total))` | "Just short" → 19 |
| Rework (lower is better) | 10 | Under 10% | `10 × min(1, (0.10 × total) ÷ reworked)`; 0 reworked = 10 | 4 allowed, 5 actual → 8 ✓; 6 → 6.7 ✓; 8 → 5 ✓ |
| Process compliance | 10 | 90% of spot-checks pass | `10 × min(1, passed ÷ (0.90 × sampled))` | Hit target → 10 ✓ |
| Verified improvements | 10 | 3 a quarter | `10 × min(1, verified ÷ 3)` | 3 of 3 → 10 ✓ |

**Team score** = the six points added unrounded, then rounded once to one decimal (R4); the displayed score decides the 70 minimum. **The Hub never shows payout, pool or peso amounts** (D8): screens show the score, the 70 minimum, the 90 target and when the quarter ends. Payouts are worked out outside the Hub.

A measure with nothing to count in a quarter earns full points and is labelled "nothing due" (D7).

## Data audit: what the Hub records today

Read from migrations 001–195, `src/types/database.ts` and the routes that write each column. "Partial" means the column exists but is incomplete, mutable, or only filled by one source.

| Needed for scoring | On-time | SLA | First-pass | Rework | Process | Improve. |
| --- | --- | --- | --- | --- | --- | --- |
| Committed due date | Partial | Partial |  |  |  |  |
| Original date frozen (baseline) | Missing |  |  |  |  |  |
| Date-change reason + when logged | Partial |  |  |  |  |  |
| Completion timestamp | Partial | Partial |  |  |  |  |
| Status-change history | Missing | Missing | Missing | Missing |  |  |
| SLA targets per severity |  | Missing |  |  |  |  |
| First response time |  | Partial |  |  |  |  |
| Client acceptance outcome | Missing |  | Missing | Missing |  |  |
| Return reason (ours vs client's) |  |  | Missing | Missing |  |  |
| Checklists on finished work |  |  |  |  | Partial |  |
| Spot-check records |  |  |  |  | Missing |  |
| Improvements register |  |  |  |  |  | Missing |
| Projects, phases, tasks, tickets | Have | Have | Have | Have | Have |  |

### What exists and can be reused

| Asset | Where | Use for |
| --- | --- | --- |
| Phase used/allotted days, overdue, health rollup | `src/lib/programme/status-report.ts` | Phase health on the overview; the scoring loaders read status history and baselines instead |
| Phase dates | `project_phases.due_date` | Phase 1's committed date is the due date of the 14 checklist items (D1) |
| Programme deliverables | `project_deliverables` (`source='programme'`, dates from the kickoff) | On-time items (D1) |
| Tasks and subtasks | `tasks` (`kind='task'` and `'checklist'`, parent/subtask depth) | On-time items at the lowest dated level (R17) |
| Delay notes with who/when | `projects.delay_note*`, `phase_programme_state.delay_note*` (migration 177, **written, not applied**) | Seed of the exception log; free text only, one note, overwritten on edit |
| Ticket SLA fields | `inbox.sla_due_at / first_response_at / resolved_at`, `inbox.priority` (low|normal|high|critical) | SLA. Today `first_response_at` comes only from the old Desk poll/import; task 513 stamps it from Hub replies instead (Zoho Desk is deactivated). `resolved_at` is set on Hub close and cleared on reopen. Note: `inbox` (customer tickets, SLA fields) and `tickets` (filed issues, severity) are separate tables. |
| Task statuses incl. `for_client_approval`, `ready_for_qa`, `post_live_qa` | migration 034 | Hook points for acceptance and rework capture |
| Checklist rows (`tasks.kind='checklist'`) | migration 163 (**written, not applied**) | Process compliance for StackShift I onboarding |
| Holidays | `hr_holidays` via `src/lib/hr/queries.ts` | Business-day SLA and escalation clocks |
| Notifications + preferences | `notifications`, `notification_preferences`, `src/lib/notifications` | Escalation alerts in-app, push, email |
| Cliq sender | `sendCliqNotification()` in `src/lib/zoho/index.ts` | Escalation to channel; currently switched off (`CLIQ_NOTIFICATIONS_ENABLED = false`) |
| Dashboard pieces | `KpiCard`, `SectionCard`, `StatusChip` in `dashboard/_components/dashboard-shared.tsx`; Recharts 3 via `next/dynamic` | Dashboard UI |
| Test-data exclusion | `loadTestScope()` + `notInList()` in `src/lib/test-data.ts` | Every scorecard query (CLAUDE.md requires it for dashboards) |
| Permission catalog | `src/lib/permissions/catalog.ts`, `can()` | Sidebar link and page access; exception approval |
| Wiki | `wiki_pages` | "Documented in the Hub" (slide 15): rules page; improvement documentation links |

### Gaps found

1.  **No status history.** `audit_logs` exists but nothing in `src/` writes to it (noted in `dashboard/_dev/_recently-moved.tsx`). Pause time, returns from client approval and reopenings cannot be reconstructed later.
2.  **Hub tasks never get a completion time.** `tasks.completed_on` is only set by the Zoho import and checklist sync. Closing a task in the Hub leaves it null; `updated_at` moves on any edit.
3.  **Due dates are overwritten.** `tasks.due_date`, `tickets.due_date` and phase dates hold only the current value, so "recorded before the original deadline" (slide 13) cannot be proven.
4.  **Delay notes are not an exception log.** One free-text note per phase/project, no reason category, no old/new date, no approver; migration 177 is not applied.
5.  **No SLA policy.** `support_sla_config` is a validation cache, not SLA targets. `inbox.sla_due_at` comes from Zoho Desk's due date or StackShift; Hub-created tickets get none.
6.  **First response is only known for Desk-polled tickets.** Hub replies (`POST /api/desk/tickets/[ticketId]/reply` and `replyOnDirectTicket()`) insert `inbox_messages` but never stamp `first_response_at`. Worse, the Desk poll overwrites it on every run with Zoho's `customerResponseTime ?? null` (`desk-ticket-poll/route.ts:344`), which may mean the customer's last response, not our first reply. _Fixed by 513: first response comes from Hub replies only; Zoho Desk is deactivated._
7.  **No waiting-on-client status on tickets.** Migration 124 folded `waiting_on_client` into `open`; statuses are now open/on\_hold/escalated/closed, so the SLA pause has nothing to key on. _Fixed by D12 / task 533: On hold with a required reason; only "waiting on client" pauses._
8.  **Four severity vocabularies.** `tickets.severity` uses Zoho's None/Minor/Major/Critical/Show stopper; `tasks.priority` is CRITICAL/HIGH/NORMAL/LOW; `inbox.priority` is already low/normal/high/critical; the meeting used Low/Medium/High/Critical.
9.  **One phase table, two names.** `milestones` is a compatibility view over `project_phases` (migration 160); programme and StackShift Access/II phases are both `project_phases` rows, told apart by `source`. Triggers go on `project_phases` only. Phase due dates are also recomputed in bulk from the kickoff (`rematerialiseProgrammeDates()`), so date changes must be captured by database triggers, not only in API routes.
10.  **Task statuses are free text** after migration 042 dropped the constraint for Zoho imports; scoring must map statuses, not trust a fixed enum.
11.  **Many migrations are written, not applied** (163, 177 and others). Anything built on them must degrade gracefully (`42703` retry) until applied.
12.  **Who is "the team"** (17 members) is not stored anywhere. Not needed: the Hub shows team scores only, and payouts are worked out outside it.

## Measure definitions (signed December 3)

Counts and exclusions are taken from slides 13–14; the data rule says how the Hub decides automatically.

### On-time delivery · 30 points

**Counts:** finished and accepted by the committed date. **Not held against us:** the date moved for a scope change or client delay, _logged before the original deadline_.  
**Items (D1, D2, R17):** every task at the lowest dated level, every programme deliverable, the 14 Phase 1 checklist items (due on Phase 1's committed date) and every Desk Inbox ticket (due at its SLA resolution deadline). Phases and the handover are not separate items.  
**Data rule:** an item counts in the quarter its committed date falls in. On time if its _first_ completion (first move to done, from the status history; R5) falls on or before the committed date, end of day Manila. Committed date = the original date, moved only by a scope change or client delay logged on or before the original deadline (R6) and approved by a PM who isn't the project owner, or an admin (D5). Reason "internal" never moves it. Tasks with no date anywhere in their chain are flagged for the spot-check (R8, R17).  
**Needs:** original dates, deadline-change log, status history.

### SLA compliance · 20 points

**Counts:** both response and resolution targets met. **Not held against us:** time waiting on the client, if recorded when it happens.  
**Data rule:** per Desk Inbox ticket, response = first public staff reply in the Hub Desk − created (D13); resolution = closed − created − time On hold with reason "waiting on client" (D12). Both must meet target. Targets come from an SLA policy per severity, inside the 7:00–19:00 weekday working window (Manila time, `hr_holidays` excluded; R1). Day targets keep the clock time on business days; weekend tickets start at 00:00 the next business day (R16). A reopened ticket resumes its clock and counts in the quarter of its final close (R9).  
**Needs:** status history, SLA policy table, first-response stamping on Hub replies, on-hold reasons.

### First-pass acceptance · 20 points

**Counts:** client accepts without a major correction. **Not held against us:** small wording or cosmetic tweaks.  
**Data rule:** each time work leaves `for_client_approval`, the project PM (D5) records one outcome: _accepted_, _accepted with minor tweaks_, _major correction_, or _new request_. First-pass rate = (accepted + minor) ÷ (all outcomes except new request), first submission only.  
**Needs:** acceptance outcome record.

### Rework · 10 points

**Counts:** instructions were complete, we did the task, it came back because it was not done as instructed. **Not counted:** client forgot something, changed their mind, or asked for something new.  
**Data rule:** a "major correction" outcome also carries a reason: _not as instructed_ (rework), _client changed / forgot_ (neither), _new scope_ (becomes a new task). Rework rate = reworked ÷ deliverables submitted.  
**D4:** a rework also fails first-pass (the same event seen two ways, as in the deck where both drop).

### Process compliance · 10 points

**Counts:** a monthly spot-check finds required fields, reviews, checklists and documentation complete. **Doesn't count:** work that's done but missing its checklist or documentation.  
**Data rule:** on the 1st of each month the Hub draws a random sample of last month's closed work, each with a checklist by work type (meeting notes: thorough checking, no Supabase errors, login/checkout/cart working). A reviewer marks pass/fail per line; the item passes only if every required line passes.  
**Needs:** spot-check tables, checklist templates per work type. **D6:** 10 items or 10%, whichever is larger, reviewed by a PM or admin not on the project; the draw is repeatable (R14); unreviewed at month close = fail (R7).

### Verified improvements · 10 points

**Counts:** live, used in real work, documented, measurable benefit. **Doesn't count:** ideas not put in place, documents no one uses.  
**Data rule:** a register entry moves proposed → live → verified. Verified needs a wiki link, evidence of use, a before/after number, and a verifier who did not submit it. Counted in the quarter it is verified.  
**Needs:** improvements table and page.

## Questions from the brief, with the agreed answers

a. How do we capture SLA automatically?

Clock starts at ticket creation; response stops at the first public staff reply in the Hub Desk (513); resolution stops at close. Every status change is logged (511), and time On hold with reason "waiting on client" is subtracted (533). Targets come from the SLA policy per priority inside the 7:00–19:00 weekday window (D3, R1). The meeting example (3-day SLA, fixed in 1 day, client says not fully fixed) resumes from 1 day used: 2 days left, minus any time waiting on the client.

b. What is the scope the customer provided?

The scope baseline is what exists at kickoff (`programme_started_at`): the order and onboarding form answers, phases and deliverables with their dates. The Hub snapshots that list and its dates when kickoff is confirmed. For a single task, the description at the moment it moves to In progress is its instruction baseline, which the rework rule reads.

c. The scope turns out to have more holes: extend the deadline?

Yes, through a logged scope change: the PM records the extra work as new linked tasks with their own dates and asks for the extra days (notes: 100 days + new scope = new date, still on time). If the hole is something the client did not provide or mention, the reason is "scope change" or "client delay" and it is excused. If we under-estimated, the reason is "internal": the new date is tracked, but on-time is still judged against the original.

d. A task goes stale or is forgotten: escalate?

Yes. A daily job raises a separate _risk level_ (it does not overwrite the priority a person set): 2 business days left → High risk, 1 day left → Critical, notify PMs and Jun, and post to Cliq once it is set up (S3). Details in [Escalation](#escalation).

e. Other items found

-   Severity vocabularies must be unified (gap 7).
-   Who may approve an exception: any PM other than the project owner, or an admin (D5).
-   Disputes: the score is live all quarter; a quarter stays provisional for 5 business days after it ends, then freezes (D15).
-   Zoho-managed work outside the Hub cannot be scored; all incentive work must live in the Hub from January 1.

## Escalation ladder (agreed: D10, R10, R15)

| Trigger | Risk level | Who is told | Channel |
| --- | --- | --- | --- |
| In progress, no time log, comment or status change for 2 business days (D10) | Stale | Assignee | In-app |
| 2 business days to due date, not yet in QA or client approval | High risk | Assignee, project PM | In-app, push |
| 1 business day to due date | Critical | All PMs, Jun | In-app, push; Cliq once set up |
| Past due, no excused extension | Overdue | All PMs, Jun; daily digest until closed | In-app; Cliq once set up |
| Critical/Show-stopper ticket not resolved within 2 hours (meeting: try 1–2 hrs, then all-hands) | All-hands | Dev team, PMs, Jun | Push; Cliq dev channel once set up |

Risk clears automatically when the item reaches QA, client approval or closed, or when an excused extension moves the date. Each step is recorded once (no repeat alerts at the same level). Test-project items alert Test Users in-app only (R15).

## Blockers

**Time-critical:** January 1 is 4 weeks away and includes the holidays. B1–B3 decide whether Q1 can be scored at all.

| # | Blocker | Effect | Unblocked by |
| --- | --- | --- | --- |
| B1 | No status-change history | SLA pause, first-pass and rework cannot be computed | Task 511, live by Dec 11 |
| B2 | Due dates overwritten; no extension log | On-time exclusions cannot be proven | Task 512, live by Dec 11 |
| B3 | Hub-closed tasks have no completion time | On-time for tasks impossible | Task 511, live by Dec 11 |
| B4 | Definitions not signed off | Resolved Dec 3 (D1–D15) | Done |
| B5 | Migrations written but not applied (163, 177 …) | Checklist and delay-note data unavailable | Operator applies pending migrations |
| B6 | Cliq is switched off and has no channel configured | No channel escalation | Setup S3 |
| B7 | Work still tracked in Zoho | That work is invisible to the score | Policy: incentive work lives in the Hub from Jan 1 |
| B8 | No SLA targets agreed | Resolved by D3 | Done |
| B9 | Programme phase and deliverable original dates depend on task 532, which waits for the in-progress programme cutover (429) | If 532 misses Sprint 0 (Dec 11), programme deliverables and checklist items cannot be scored for on-time in Q1 | 429 finished, or its owner takes 532's file edits (your call) |
| B10 | First-response source | Resolved: Zoho Desk is deactivated, so all replies are timed in the Hub | Done |

## Setup needed

1.  **S1 Apply pending migrations** and the new ones in the right order on production (operator).
2.  **S2 pg\_cron jobs** for daily escalation, daily snapshot (00:05 Manila) and monthly spot-check draw, reading URL/secret from Supabase Vault as CLAUDE.md requires.
3.  **S3 Zoho Cliq:** create or choose the escalation channel, set `ZOHO_CLIQ_WEBHOOK_URL`, `ZOHO_CLIQ_WEBHOOK_TOKEN`, `ZOHO_CLIQ_DEV_WEBHOOK_URL` in Vercel, and turn the sender back on behind an env flag.
4.  **S4 Jun's profile** identified for the "notify Jun" rule (verify the profile ID before seeding).
5.  **S5 SLA policy rows** per priority with the 7:00–19:00 window and Asia/Manila timezone (seeded by task 513).
6.  **S6 Checklist templates** per work type for spot-checks (StackShift I build, support fix, content change …).
7.  **S7 Permission seeds:** `nav.team_performance`, `performance.approve_exception`, `performance.spot_check`, `performance.verify_improvement` (no quarter close: quarters freeze automatically, D15).
8.  **S8 Wiki page** "How the team score works" (slide 15), linked from the dashboard.
9.  **S9 Team briefing:** log date changes with the right reason when they happen, put tickets On hold with the right reason, reply to clients from the Hub Desk; PMs record client outcomes.
10.  **S10 December clean-up:** PMs set a reason on every ticket already On hold (R3), and the operator confirms the old Zoho Desk poll job (`stackshift-desk-ticket-poll`) is unscheduled (QA check W7).

## Decisions · resolved December 3, 2026

All fifteen decisions were answered by the product owner. Bold marks where the answer differs from the original recommendation.

| # | Question | Decision |
| --- | --- | --- |
| D1 | On-time unit | **Changed Dec 3: every task and programme item.** Each task, and each 120-day programme deliverable, with a due date is one item, judged against its original date. The 14 Phase 1 checklist items count too, each due on Phase 1's committed date. Phases and the handover are no longer counted separately, so nothing is counted twice. Desk Inbox tickets still count (D2). |
| D2 | Do support tickets count toward on-time delivery? | **Both measures.** A Desk Inbox ticket counts toward SLA and toward on-time. Its committed date is its resolution deadline, so a ticket resolved late loses points in both measures (accepted double effect). |
| D3 | SLA targets per priority | Critical 1h / 4h · High 4h / 1 day · Normal 1 day / 3 days · Low 1 day / 5 days (response / resolution, inside the 7:00–19:00 weekday window, Manila; R1). |
| D4 | Does rework also fail first-pass? | Yes, both. |
| D5 | Who records outcomes and approves exceptions? | Project PM records client outcomes; any PM other than the project owner, or an admin, approves exceptions. |
| D6 | Spot-check sample and reviewer | 10 items or 10% of last month's closed work, whichever is larger; reviewer is a PM (or an admin) not on that project. _Updated Dec 3: the Hub has no QA reviewer role, so QA is dropped as a reviewer._ |
| D7 | Measure with nothing to count | Full points, labelled "nothing due". |
| D8 | Who sees peso amounts? | Nobody, in the Hub. No payout, pool or peso text anywhere; screens show when the quarter ends. |
| D9 | Priority vocabulary | Low / Normal / High / Critical everywhere; Zoho values mapped onto it. |
| D10 | Stale threshold | **2 business days** with no time log, comment or status change. |
| D11 | What is a "ticket" for SLA? | Desk Inbox rows only. |
| D12 | How is waiting on the client recorded? | **"On hold" with a required reason.** Putting a ticket on hold asks why (e.g. waiting on client, waiting on a third party, internal blocker). Only "waiting on client" pauses the SLA clock. The reason prompt ships with the capture layer (task 533, Dec 11). |
| D13 | First-response time | **Hub Desk only.** Zoho Desk is deactivated (user, Dec 3), so every reply is sent from the Hub and first response is the first public staff reply in the Hub Desk. Internal notes, auto-acknowledgements and the client's own messages don't count. Zoho's value is never used. |
| D14 | Programme phase original dates | Fixed when the PM first confirms kickoff. A later kickoff change asks for one reason, stamped on every phase and deliverable it moves; programmes already running are back-filled (R2). No automatic fix if never confirmed. |
| D15 | When does a quarter freeze? | Provisional for 5 business days after the quarter ends (Q1: until Wed Apr 7, holidays skipped), then frozen automatically. Exceptions approved in that window count; still pending at the freeze = not approved. |

### Rule details · resolved December 3, 2026

Narrower questions raised by QA and the date-change dialog design. R14–R16 are Orchestrator defaults that follow existing Hub rules.

| # | Question | Decision |
| --- | --- | --- |
| R1 | SLA working window | 7:00–19:00 Mon–Fri, Manila (the team clocks in between 7 and 10am). Hour targets count only inside this window; day targets mean "by the same time N business days later". Weekends and HR holidays pause. |
| R2 | Programmes already running when task 532 ships | Back-filled automatically: today's kickoff is treated as confirmed and today's phase dates become the original dates. |
| R3 | Tickets already On hold on Jan 1 | December clean-up: PMs set a reason on every held ticket in the last week of December, using a new "On hold, no reason" Inbox filter. |
| R4 | Rounding at the 70 minimum | The displayed score decides (69.98 shows 70.0 = not below 70). The team score is the unrounded sum, rounded once. |
| R5 | Reworked work: which date counts for on-time | The first delivery to the client: on-time is judged on the first submission, so rework doesn't also make the item late. |
| R6 | Extension logged on the deadline day | Counts as before the deadline (any time that Manila date). |
| R7 | Spot-check item unreviewed at month close | Counts as a fail. |
| R8 | Work with no committed due date | Not scored for on-time, but flagged and counted as a missing required field in the process spot-check. |
| R9 | Ticket resolved, reopened, resolved again | Counted once, in the quarter of its final close; the SLA clock resumes on reopen. |
| R10 | Critical-ticket all-hands alert | After 2 real (wall-clock) hours unresolved, any time of day. |
| R11 | Pause pushes a deadline past quarter end | The ticket counts in the quarter of its deadline as it stands at resolution. |
| R12 | Moving a date earlier / clearing it | Earlier: no prompt (still logged). Clearing a committed date: same reason prompt as moving it later. |
| R13 | Where the reason prompt appears | Everywhere a committed date can change, legacy project pages and filed tickets included. |
| R14 | Spot-check draw | Repeatable: re-running the draw for a month returns the same sample (Orchestrator default). |
| R15 | Alerts on test projects; repeat alerts | Test-project escalations go in-app to Test Users only, never Cliq. An item alerts once per new raise to a level (Orchestrator defaults). |
| R16 | Day targets: weekends, holidays and pauses | A ticket created on a weekend or holiday starts its clock at 00:00 of the next business day (Sat 10:00 + 1 business day = end of Monday), so a later ticket is never due sooner. A pause or closed-then-reopened gap moves the deadline by the business time it covered (Fri 15:00 → Mon 11:00 = 20h). Weekday tickets keep "same time N business days later" exactly (Orchestrator + Backend). |
| R17 | Subtasks and on-time | The lowest dated level counts: a task is an item if it has a due date and no dated subtask under it. A parent with dated subtasks is judged through them; an undated subtask is ignored and its dated parent counts. A task is flagged for having no due date when it is a lowest-level task (no subtasks), has no due date, and no task above it has one. A parent with subtasks is never flagged, so each flag stands for one item that would have counted. |
| R18 | What the dashboard shows before Jan 1 | December 2026 runs as a trial, labelled "Trial · December 2026", so the team sees it working and QA can check it against a hand count. It never enters the quarter history. On Jan 1 the dashboard switches to Q1 2027. |
| R19 | Who sees what | Everyone sees the same team totals: the scoring code (`src/lib/scorecard/**`, server only) reads all non-test projects, a documented CLAUDE.md exception. Every page that lists items (measure pages, needs-attention, escalations, exceptions, spot-checks) shows only items from projects the viewer can already open (in practice this limits developers only, to projects they're on; PMs and admins see every project); the rest are counted but not listed, and no names or IDs from them reach the browser. |
| R20 | Which quarter a spot-check counts in | The quarter it is drawn in: Q1 counts the checks drawn Jan 1, Feb 1 and Mar 1 (December, January and February's work). Every check gets the full 8-business-day review window before its quarter freezes. |

## What we build

### Pages

-   `/performance` · Overview: a live vital-signs monitor (a running trace whose beat height is today's quarter-to-date score, recalculated every 5 minutes), the change since yesterday, six measures, needs-attention list.
-   `/performance/[measure]` · one page per measure: the calculation in a sentence, the what-if ladder (slides 7–8), every counted item with its outcome, exclusions.
-   `/performance/escalations` · items at High risk, Critical, Overdue, Stale.
-   `/performance/exceptions` · deadline changes and waiting-on-client claims, pending and approved.
-   `/performance/spot-checks` · this month's sample with checklists.
-   `/performance/improvements` · register and verification.
-   `/performance/quarters` · quarter history: each quarter's team score and six measure scores, frozen when the quarter ends.

### Data (new)

-   `status_events` (entity\_type, entity\_id, from\_status, to\_status, actor\_id, at) filled by triggers on `tasks`, `inbox`, `tickets`, `project_phases`, `project_deliverables`; carries the on-hold reason and note.
-   Baseline columns: `baseline_due_date` on tasks, tickets, phases and programme deliverables, set once (programme rows at kickoff confirmation); `tasks.completed_on` stamped on close.
-   `deadline_changes` (entity, old\_date, new\_date, reason: scope\_change | client\_delay | internal, note, recorded\_at, recorded\_by, approved\_by, approved\_at).
-   `sla_policies` (priority, response and resolution targets each with a unit: window minutes or business days; window 07:00–19:00; Asia/Manila).
-   `inbox.hold_reason`, `hold_note`, `hold_since` (waiting\_on\_client | third\_party | internal\_blocker).
-   `acceptance_reviews` (entity, submission\_no, outcome, return\_reason, recorded\_by, at).
-   `spot_checks`, `spot_check_items`, `checklist_templates`.
-   `improvements` (title, description, status, live\_at, wiki\_page\_id, evidence, metric\_before, metric\_after, submitted\_by, verified\_by, verified\_at).
-   `risk_level` + `risk_raised_at` on tasks and tickets.
-   `scorecard_snapshots` (day or quarter, measure, numerator, denominator, points, frozen) daily at 00:05 Manila for "since yesterday", plus the frozen quarter rows.

### Logic

-   `src/lib/scorecard/score.ts`: pure formulas above, with a `score.check.ts` asserting every deck example.
-   `src/lib/scorecard/measures/*.ts`: one loader per measure, paginated (1000-row rule), test data excluded; the live score is cached for 5 minutes.
-   `slaDeadline()`: business-time deadlines (R1, R16) with pauses and reopen gaps, checked against QA's fixtures.
-   Escalation and snapshot routes under `/api/cron/` accepting `x-cron-secret`.

### Not in scope

Individual scores or rankings, salary data and per-person payouts, Zoho back-fill of 2026 history, AI summaries of the score (can follow once the numbers are trusted).

Prototype and sprint plan are separate artifacts. Nothing here is implemented yet.
