# Hub measurements: notes, definitions and data audit

**Date:** 2026-12-04
**Status:** Draft for discussion (meeting 2026-12-05). Nothing here is built or decided yet.
**Source:** Allen's notes "WEBRIQ HUB" (2 pages), the brainstorm on 2026-12-04, and a read-only code audit of `main`/`allen-branch` (dd7ef00). No database was queried; "not applied" comes from repo docs.

---

## 1. What we said we want to measure (Allen's notes, written up)

### 1.1 On-time delivery
- The **original task** counts as delivered when it is completed by its due date.
- Work found **outside the original scope** becomes a **new subtask with its own timeline**, so it does not make the original task late.

### 1.2 SLA compliance (tickets/issues)
- Example: a 3-day SLA. Fixed in 1 day = 2 days to spare.
- The customer replies that it is **not fully fixed**: open question whether the remaining time continues ("-1 day, 1 day left") or restarts.

### 1.3 Scores per task, project, client and quarter
- About 100 tasks per quarter, N clients (1 to 100).
- Each task gets a score, e.g. Task 1 = 93.7 (Project 1), Task 2 = 90 (Project 1), Task 3 = 70 (Project 2). These roll up to projects and clients.
- "Verified improvements" sits outside these scores; it's about process.

### 1.4 Project phases
- Project 1, on time: Onboarding 5 days, Planning 3 of 5 days, Development 20 days, total 30 days.
- Project 1, with an extension: Onboarding 10 days (late), Planning 5 days, Development 20 days. Total 30 days, but **Extension: +20 days, Reason: why?** Every extension needs a reason.
- Project A: scope fits in 100 days. New scope adds +10 days, so 120 days still counts as on time. New scope is recorded as equivalent tasks.

### 1.5 Severity, response and resolution (developer flow)
1. The developer picks the project and creates the task or issue.
2. **Severity:** Low, Medium, High, Critical.
   - **Response time:** the help desk replies immediately.
   - **Resolution time:** how long the fix takes. The developer must give an **ETA**. If the ETA is hard to meet, escalate. Try to fix within **1-2 hours**, then escalate. Otherwise **CRITICAL all-hands**.
   - **High and Critical** tasks and tickets notify a channel (Cliq or similar) and the PMs.

### 1.6 Process compliance
- Thorough checking before release.
- Supabase errors.
- Problems on customer sites: login, checkout, carts.

---

## 2. Definitions (proposed, for the meeting)

| Measure | Applies to | Proposed definition | Counts as met when |
|---|---|---|---|
| On-time delivery (task) | Tasks | Completed date vs the due date agreed at planning (the baseline), not the latest edited date | Completed on or before the baseline, or before an approved extension that isn't our fault |
| On-time delivery (phase/project) | Projects | Actual days per phase vs planned days; project total vs baseline plus approved extensions | Actual ≤ planned + approved extensions |
| Response time | Tickets / inbox | Time from ticket created to the first staff reply | Within the severity's response target |
| Resolution time | Tickets / inbox | Time from created to resolved, minus time paused on "waiting for customer" | Within the severity's resolution target |
| SLA compliance % | Tickets | Tickets resolved within target ÷ tickets resolved in the period | — |
| Reopen rate | Tickets, tasks | Items reopened after "done" ÷ items done | Lower is better; feeds quality |
| Extension | Tasks, phases, projects | A recorded change to a baseline date: days added, reason category, note, approver, date | Reason "customer delay" or "new scope" doesn't count against us |
| New scope | Tasks | Work added after kickoff, flagged and linked to the original scope; it has its own timeline | Measured on its own |
| Task score (0-100) | Tasks | To decide: e.g. on-time (50) + no reopen (25) + SLA met / ETA kept (25) | — |
| Project / client / quarter score | Roll-up | Average of task scores, weighted by size (hours) or not, to decide | — |

### 2.1 Answers proposed for Allen's questions
**a. How do we capture the SLA automatically?**
- Severity is set when the ticket is created and gives two targets: respond-by and resolve-by.
- The hub stamps the first staff reply (response) and the move to Resolved (resolution) itself.
- "Waiting for customer" pauses the clock.
- A customer reply saying "not fixed" **reopens** the ticket: the clock **continues** (no fresh SLA) and the reopen is counted. In the 3-day example: fixed after 1 day, reopened, so 2 days remain minus any time spent waiting.

**b. What is the scope the customer gave us?**
- At kickoff, freeze a **baseline**: the order/package (StackShift order services, product), the agreed task list, and planned days per phase.
- Anything created later can be tagged **new scope** (by choice or when created after the baseline date).

**c. The original scope turns out to have more holes: do we ask for a deadline extension?**
- Yes, but as a recorded **extension request**, never a silent edit of the due date.
- Reason category: customer delay / new scope / underestimate (ours) / dependency / other. Plus days added, an approver and a note.
- Reports show both plans: "30 days planned, +20 approved (new scope), delivered in 50: on time against the approved plan".

**d. Stale or forgotten tasks: an escalation ladder.**

| Trigger | Action |
|---|---|
| 2 days before due, not done | Mark **High Risk**; notify the assignee |
| 1 day before due, not done | Mark **Critical**; notify the assignee, the project PM (owner), the lead (Jun) and the Cliq channel |
| Overdue | Daily reminder to the same people until done or extended |
| No update for N days, whatever the due date | Mark stale; notify the assignee and the PM |
| Critical ticket with no ETA after 1-2 hours | Escalate to the PM, the lead and the channel ("all-hands") |

Each alert is sent **once per stage**, so there's no spam. The risk flag is separate from priority, so the original priority is kept for reporting.

**e. Other questions this raises (for the meeting)**
- Business hours or calendar hours for the SLA? Weekends and holidays (the HR holiday calendar exists)?
- Who sets severity (customer, help desk, PM), and can it change? Is a downgrade logged?
- Phase lengths: fixed per package/classification, or set per project at kickoff?
- Severity scale: one shared scale for tasks, project tickets and the inbox (today there are three, see 3.4).
- Escalation by **role** (lead, PM) rather than by name, so "Jun" is a setting.
- Score weights, and whether to weight by hours.
- Process compliance (site monitoring, error tracking) in phase 1, or later?

---

## 3. Audit: what the hub captures today

Legend: ✅ exists · 🟡 partial · ❌ missing. File references are relative to the repo.

**Naming note:** migration 147 renamed the tables. The old support `tickets` is now **`inbox`**; the old project `issues` is now **`tickets`**; `issue_comments` is now `ticket_comments`. In the app, "Desk inbox" = support tickets and "Tickets" = project issues.

### 3.1 Tasks and project tickets
| Data point | State | Detail |
|---|---|---|
| Created, start date, due date/time | ✅ | `tasks.created_at`, `start_date` (035), `due_date`, `due_time` (110); tickets `due_date`, `due_time` (128) |
| Completed / closed date | 🟡 | `tasks.completed_on` is only set by the Zoho import and the checklist sync. **The task PATCH route doesn't set it** (`api/v2/tasks/[taskId]/route.ts:94-101`). Project tickets have no closed date |
| Status | 🟡 | Free text in the DB. The API allows 8 values: open, in_progress, ready_for_qa, testing_completed, for_client_approval, ready_to_merge, post_live_qa, closed |
| Status history (when each status was entered) | ❌ | `audit_logs` exists (025) but nothing writes to it (`dashboard/_dev/_recently-moved.tsx:10`) |
| Priority / severity | 🟡 | Tasks: low/normal/high/critical. Project tickets: Zoho severity only (Show stopper/Critical/Major/Minor/None), no priority |
| Assignee | ✅ | `assignees[]`, `assignee_id` |
| Estimate vs actual hours | 🟡 | Tasks: `estimate_hours` + `time_logs` (timer/manual). Tickets: time logs only, no estimate |
| ETA from the developer | ❌ | No field |
| Baseline (original) due date | ❌ | A due-date edit overwrites it; no history, no reason |
| Reopen count | ❌ | — |
| Scope / new-scope flag | ❌ | Only `parent_task_id` + `created_at` hint at "added later" |
| Existing metrics | 🟡 | Total vs closed counts (`get_project_task_counts`), dev dashboard overdue count + oldest overdue, "(ND)" overdue badge. No on-time %, averages or scores |

### 3.2 Desk inbox (support tickets) and SLA
| Data point | State | Detail |
|---|---|---|
| Priority | ✅ | low/normal/high/critical |
| SLA targets | 🟡 | `support_sla_config`: critical 4h, high 8h, normal 24h, low 72h (migration 169, **not applied**; defaults hard-coded in `src/lib/stackshift-support/sla-logic.ts:2`) |
| SLA due time | 🟡 | `inbox.sla_due_at` is computed only for StackShift-direct tickets. Desk-imported tickets take Zoho's due date. **Email-ingested tickets get none.** Calendar hours, no business hours |
| SLA pause | ❌ | `on_hold` exists, but the clock doesn't stop |
| Breach record | ❌ | "Overdue" is computed on the fly (`desk/inbox/page.tsx:77`); nothing is stored and no alert is sent |
| First response | 🟡 | `inbox.first_response_at` comes from Zoho `customerResponseTime` (probably the wrong field). Hub replies don't set it. **It can be derived:** the first `inbox_messages` row with `author_type='staff'` |
| Resolved at | 🟡 | `inbox.resolved_at` exists. An email reopen doesn't clear it |
| Reopen | 🟡 | A customer email reopens a closed ticket (`api/cron/email-poll/route.ts:268`), but no count or timestamp is kept. StackShift keeps a customer status log (50 entries) |

### 3.3 Projects and phases
| Data point | State | Detail |
|---|---|---|
| Kickoff | 🟡 | `programme_started_at`; editing the kickoff overwrites it |
| Planned phase days | 🟡 | Programme projects (StackShift I, 120 days): 5 phases in `src/config/customer-phases.ts` (Onboard 1-15, Migrate & Rebrand 16-30, Publish 31-60, AI Visibility 61-90, Optimize 91-120); `project_phases.day_start/day_end` (160) |
| Actual phase start/end | 🟡 | `project_phases.actual_start_date/actual_completed_date`, **only for programme projects**. Access, Access Plus, FlowForge and StackShift II (the generic engine) get no actual dates |
| Phase late / health | ✅ (programme) | Status report: days allotted vs used, days overdue, `needs_attention` (>3 days over), `at_risk` (≤2 days left and <50% of deliverables done). This is the closest thing to "Onboarding 5 planned, 10 actual" |
| Project completion date | ❌ | No `completed_at`; completing the last phase doesn't set `projects.status` |
| Extensions | 🟡 | Free-text `delay_note` per phase and per project (177), overwritten in place. No days added, new date, reason category or approver |
| Baseline plan | ❌ | Plans are changed by overwriting `day_end`, due dates or kickoff |
| Original scope | 🟡 | `stackshift_orders` (services, classifications, proposal/spec files, approver, approval date) and `customer_products`. No SOW or change requests |
| Phases named Onboarding / Planning / Development | ❌ | The notes' phase names don't match the programme's 5 phases. Decide the phase model per classification |
| Quarter grouping | ❌ | Filters cover day/week/month/custom only |
| Known bug | — | The `onboarding_status` trigger (109) still reads the legacy `customer_phases` table, so its `completed` value is likely stale |

### 3.4 Escalation and notifications
| Data point | State | Detail |
|---|---|---|
| In-app + Web Push | ✅ | `notifications` + `push_subscriptions`. Fired by mentions, membership, programme reminders, plan approvals, HR, Drive shares, StackShift alerts. **Not by task/ticket create, assign, priority or due date** |
| Zoho Cliq | 🟡 | `sendCliqNotification(msg, "pm"\|"dev")` posts to 2 channel webhooks, but **`CLIQ_NOTIFICATIONS_ENABLED = false`** (`src/lib/zoho/index.ts:468`), so nothing is sent. Per-person DMs are planned (task 460) |
| Email to staff for escalations | ❌ | SMTP is used for invites, OTP and lockouts only |
| Due-date reminder cron | 🟡 | Only `daily-programme-reminders` (09:00) for programme deliverables and phases: "due in ≤5 days", "overdue", "phase running late". Sent once per key (`programme_notifications`). **Nothing scans `tasks`, `tickets` or `inbox.sla_due_at`** |
| Risk flag / auto escalation | ❌ | `inbox.status='escalated'` is manual only |
| Routing: project PM | 🟡 | `project_members.is_owner` (one owner per project). `notifyProjectMembers(..., {ownerOnly})` already routes to them |
| Routing: lead ("Jun") | ❌ | Only a display label in `customer-phases.ts`; no lead role or setting |
| Priority vocabularies | 🟡 | Three scales: tasks/inbox (low..critical), project tickets (Zoho severity), classifications (CRITICAL..LOW) |
| Daily PM digest | 🟡 | 08:00, but it reads the old classification pipeline, **not tasks, tickets or inbox** |

### 3.5 Process compliance
| Data point | State | Detail |
|---|---|---|
| Error tracking (Sentry etc.) | ❌ | Supabase errors go to `console.error` only |
| Logs that exist | ✅ | `llm_invocation_logs`, `mcp_tool_invocation_logs`, `stackshift_support_audit`, `validation_logs`, `kb_lint_logs`, `digest_logs` |
| Customer site checks (login, checkout, cart) | ❌ | Only `checkLiveUrl` (one GET after a Sanity execution) |
| QA / "thorough checking" record | ❌ | Task statuses include ready_for_qa / testing_completed, but no history (see 3.1) |

### 3.6 How the app behaves today (QA walkthrough)
QA, 2026-12-04, look-only, on localhost with production data and a Super Admin session. Screenshots are in `.playwright-mcp/walkthrough/`.

- **Task detail:** shows status, priority, phase, due and start date/time, estimate, assignees, description and notes, with tabs for comments, attachments, time logs and subtasks. **It does not show** the created date, completed date, total time logged, any overdue/at-risk badge or any history. An overdue In Progress task (due 11/30) looks the same as an on-time one.
- **Project ticket detail:** the same 8 statuses as tasks, plus severity (Show stopper/Critical/Major/Minor/None). It has no priority, no response or resolution time and no history. The /desk/tickets "Responded" column shows "—" on every visible row.
- **Desk inbox conversation:** the side panel has Created, Resolved, Priority, **SLA Due** and **First Response**. On the sampled ticket both SLA Due and First Response were empty. Every message has a timestamp and a staff/customer author, so the first response can be worked out by hand.
- **Lists:**
  - `/dashboard/tasks` has 7,975 tasks. The Overdue filter gives **1,174**, many of them old Zoho-era tasks, so they need a clean-up or a cut-off date before any score. Overdue rows are not highlighted.
  - `/desk/tickets` has 17 tickets, 0 overdue.
  - Bug: list status pills show raw labels ("For Client_approval", "Ready For_qa").
- **Projects (StackShift I):**
  - The Timeline has the kickoff date, the programme day, the 5 phases with done/total deliverables, overdue banners, and project and phase notes.
  - The Status Report shows Used/Allotted days (e.g. "69/30d (39d overdue)"), Days left and Health ("Needs attention").
  - **There is no go-live date field.**
- **Dashboards:** `/dashboard` shows clients in the programme (39 of 226), running late (14), handover due this week, a 120-day programme chart with "N days late / On track", and a weekly report export. There is no on-time %, average response/resolution time or SLA % anywhere. The dashboard takes about 20s to load.
- **Notifications:** the bell shows programme lateness and HR reminders. There is no notification settings page (`notification_preferences` is unused), and Cliq is not visible in the UI (the code exists but is disabled; see 3.4).
- Side effect: opening a project page records a "recently viewed" entry (`POST /api/v2/projects/<id>/view`) for the viewer. It happened for 2 projects during the walkthrough and is harmless.

---

## 4. What's missing, grouped into building blocks

| # | Block | What it adds | Builds on |
|---|---|---|---|
| B1 | Status history | One `*_status_history` row (from, to, at, by) per task/ticket/inbox status change; a reliable completed/closed date | `audit_logs` scaffolding or a DB trigger |
| B2 | Baseline + extensions | Baseline due date per task and planned days per phase, frozen at kickoff; an extensions table (entity, days added, new date, reason category, note, requested by, approved by, at) | `delay_note` (keep as the note) |
| B3 | Severity + SLA | One severity scale; SLA policy per severity (response and resolution); SLA due on **every** inbox ticket (email too); pause on waiting-for-customer; a stored breach flag; hub-stamped first response; reopen count | `support_sla_config`, `sla-logic.ts`, `inbox_messages.author_type` |
| B4 | Scope | A new-scope flag on tasks (with a link to the extension); the original scope captured at kickoff | `stackshift_orders`, `customer_products` |
| B5 | ETA | A developer ETA on tasks and tickets (required for High/Critical), and an ETA-change log | — |
| B6 | Escalation engine | A cron scanning tasks, tickets and inbox for due-in-2-days / 1-day / overdue / stale / no-ETA; sets a risk flag; sends once per stage to the assignee, PM (owner), lead and Cliq | `programme/reminders` pattern, `notifyProjectMembers(ownerOnly)`, Cliq (enable) |
| B7 | Roles for routing | A lead/escalation contact setting (by role); the PM per project | `project_members.is_owner` |
| B8 | Phase actuals for every engine | Actual start/end on generic-engine milestones; a project completion date | `project_phases` |
| B9 | Scores + reporting | Task score, project/client/quarter roll-ups, on-time %, SLA %, average response/resolution, reopen rate; a staff dashboard; a v2 digest | B1-B5 |
| B10 | Process compliance | Error tracking, synthetic checks of customer sites (login, checkout, cart) | New |

Suggested order: B1 → B3 → B2 → B6/B7 → B5 → B4 → B8 → B9. B10 runs separately. Scores (B9) are only trustworthy once B1-B3 have collected data for a while. Data before B1 has no status history, so it can't be scored the same way.

## 5. Decisions needed tomorrow
1. The severity scale and the response/resolution targets per severity (keep 4/8/24/72h?).
2. Business hours or calendar hours; weekends and holidays.
3. Reopen rule: the clock continues (proposed) or restarts.
4. Extension reason categories, and which ones count against us.
5. The phase model per classification (Onboarding/Planning/Development vs the programme's 5 phases), and who sets planned days.
6. The escalation ladder (2 days / 1 day / overdue / stale N days / no ETA in 1-2h), the recipients by role, and the Cliq channel(s).
7. Score formula and weights; roll-up by count or by hours.
8. Is process compliance (B10) in the first version or not?
9. Old data: 1,174 tasks show as overdue (many from the Zoho era). Close or archive them, or start measuring from a cut-off date (e.g. the start of Q1 2027)?
10. Project end date: add a go-live / completion date field (there's none today) and decide who sets it.
