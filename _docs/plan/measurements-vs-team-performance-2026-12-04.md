# Measurements audit vs Team Performance plan

**Date:** 2026-12-04, for the measurements meeting on 2026-12-05.
**Compares:**
- `_docs/plan/measurements-audit-2026-12-04.md`: Allen's notes, the manager's audit and the QA walkthrough, written 2026-12-04.
- `_docs/plan/team-performance/` (spec, sprint plan, prototype) plus task docs 511-514, 518-521, 523-527, 529-533 on `main`: Brandon's Orchestrator session, commit b1e679b, 2026-12-03.

**Status:** the two plans don't overlap in code. Brandon's plan is docs only: every task is planned, none is implemented. Our audit is docs only too.

---

## 1. Bottom line

1. **Brandon's plan already answers Allen's questions a-d, and goes further.** It covers on-time, SLA, first-pass acceptance, rework, process compliance and verified improvements. Each is scored against the 2027 incentive deck, with **15 decisions (D1-D15) and 20 rules (R1-R20) marked "signed December 3"**. It has a dated sprint plan: the capture layer by Dec 11, then a December dry run, and measuring from **Jan 1 2027**.
2. **Our audit found the same core gaps**, independently: no status history, no completion date on Hub tasks, overwritten due dates, free-text delay notes, a thin SLA, the wrong first-response source, Cliq switched off, and several severity scales. Both reads agree on what's missing.
3. **Recommendation:** use Brandon's plan as **the** plan. Don't start a parallel one from our audit. Bring our audit's **extra findings (section 3)** to the meeting as additions and risks. Re-check the decisions Allen's notes answer differently (section 4).

## 2. Where the two agree

| Topic | Our audit (building block) | Brandon's plan (task) |
|---|---|---|
| Status history + completion date | B1 | 511 `status_events` via triggers + `tasks.completed_on` stamped on close |
| Original date + extension log with reason/approver | B2 | 512 `baseline_due_date` + `deadline_changes` (scope_change / client_delay / internal; approver ≠ project owner) + 514 reason dialog; 532 programme baselines at kickoff |
| Severity + SLA policy, first response, pause | B3 | 513 `sla_policies` + first response from Hub replies; 533 On hold with a required reason (only "waiting on client" pauses) |
| Reopen: clock continues | B3 | R9: clock resumes, counted in the quarter of the final close |
| New scope as linked tasks | B4 | Answer (c): new linked tasks + a scope-change reason |
| Escalation ladder | B6, B7 | 524: stale 2 business days, High risk at 2 days, Critical at 1 day (all PMs + Jun), Overdue daily, all-hands at 2h for critical tickets; a separate `risk_level` (priority is untouched) |
| Scores, roll-ups, quarter | B9 | 518 score lib, 519 loaders + API, 521 overview, 526 measure pages, 529 snapshots + quarter freeze, 530 quarters |
| Process compliance | B10 | 525/527: monthly manual spot-check with checklists (incl. "no Supabase errors, login/checkout/cart") |

Brandon's plan also has items ours doesn't: first-pass acceptance and rework (`acceptance_reviews`, 523), an improvements register (529), business-hours SLA (7:00-19:00 Manila, HR holidays), the trial period, a quarter freeze, and the rule that no payout amounts are shown.

## 3. Our findings that Brandon's plan doesn't cover (add to the meeting)

| # | Finding | Why it matters for his plan | Suggested handling |
|---|---|---|---|
| F1 | **1,174 tasks already show as overdue** (`/dashboard/tasks`, many Zoho-era) | 524's "Overdue → all PMs + Jun, daily" would alert on all of them on day one | 524: only escalate items with a committed date ≥ the start date (Dec 2026 trial / Jan 1), or bulk-close/archive stale Zoho tasks first |
| F2 | **`support_sla_config` already maps priority → hours** (critical 4, high 8, normal 24, low 72; migration 169, `sla-logic.ts`), and StackShift-direct tickets use it for `sla_due_at` | His spec calls it "a validation cache, not SLA targets". 513's new `sla_policies` would make two SLA sources | 513: replace or migrate `support_sla_config` and point `create-ticket.ts` at `sla_policies`, so there's one source |
| F3 | **Email-ingested inbox tickets get no `sla_due_at`** | His gap 5 says "Hub-created tickets get none". The email-poll path is the other entry point | 513 must set the SLA on every inbox insert (trigger), not per route |
| F4 | **An email reopen doesn't clear `resolved_at`** (`api/cron/email-poll/route.ts:268`) | His spec says `resolved_at` is "cleared on reopen"; that only holds for the Hub status route | 511/513: clear it in the trigger, or use `status_events` for the final close |
| F5 | **Only Developer assignees see Add Time Log** on task/ticket pages (GET `canAdd`); the API allows any assigned staff | D10 "stale = no time log, comment or status change" may flag PM/admin-owned tasks unfairly | Decide (it's Allen's open question 3b); fix if any assigned staff should log time |
| F6 | **`notification_preferences` is unused**; no settings page | His reuse table lists "Notifications + preferences" | 524: either wire it up or drop it from the plan |
| F7 | **Daily PM digest reads the old classification pipeline**, not tasks/tickets/inbox | His "Overdue → daily digest" assumes a digest that knows about tasks | 524 needs its own digest content |
| F8 | **The `onboarding_status` trigger (migration 109) still reads `customer_phases`**, which nothing writes | Stale "completed" values on projects | Separate small bug task |
| F9 | **No project completion / go-live date**; generic-engine projects (Access, Access Plus, FlowForge, StackShift II) get no actual phase dates | Fine for his D1 (phases aren't items), but Allen's notes score phases ("Onboarding 5 planned, 10 actual") | Decide in the meeting whether phase-level reporting is wanted (see 4.3) |
| F10 | **`/dashboard` takes about 20s to load** | A live `/performance` score recalculated every 5 minutes must not repeat that | 519: the 5-min cache is right; budget the query time |
| F11 | **Migration 177 (delay notes) status is unclear**: the context doc says not applied, but the 455 test report says applied | His B5 assumes not applied | Check read-only (like the 195 check) before 512 builds on it |
| F12 | **Task number clash**: his 511-533 vs our 511-523 | Ambiguous references | Agreed 2026-12-04: our new tasks start at 540 |
| F13 | **Status pills show raw labels** ("For Client_approval", "Ready For_qa") | Cosmetic; seen on the screens his plan builds on | Small UI task |

## 4. Where Allen's notes differ from the signed decisions (re-check tomorrow)

1. **Severity names.** The notes say Low / **Medium** / High / Critical; D9 says Low / **Normal** / High / Critical. A wording choice; D9 matches the existing data.
2. **Response/resolution targets.** The notes say "help desk replies immediately", "fix within 1-2h then escalate, otherwise critical all-hands". D3 says Critical 1h/4h, High 4h/1 day, Normal 1 day/3 days, Low 1 day/5 days (business hours), plus all-hands after 2 real hours for critical tickets (R10). Confirm D3 matches "replies immediately".
3. **Phase-level on-time.** The notes score phases ("Onboarding 5 days on time, Planning 3 of 5", project total 30 days + 20 days extension). D1 counts **tasks and deliverables only**; phases and the handover are not separate items. Decide whether a phase report is still wanted as information, even if it isn't scored. It exists today for StackShift I only (status report), not for other engines (F9).
4. **Developer ETA.** The notes: "must provide an ETA; if hard to meet, escalate". Brandon's plan has no ETA field; escalation runs off the due date and the 2h critical rule. Decide whether an ETA field is needed.
5. **Per-task scores (93.7 / 90 / 70).** The notes imply a score per task. Brandon's plan scores the **team** per quarter, with no per-task or per-person score (deck slide 17). Confirm that a task-level score isn't wanted.
6. **Process compliance.** The notes list "Supabase errors" and "login/checkout/carts". His plan handles these as **manual spot-check lines**, not automatic monitoring. Decide whether automatic error tracking / site checks are wanted later (our B10).

## 5. Suggested agenda for 2026-12-05
1. Confirm Brandon's plan as the single plan; who owns it and who builds (his plan assumes Senior Backend Dev, UI/UX Expert and QA sessions; our team is developer-1, developer-2 and QA).
2. Walk through the section 4 differences; record any changed decisions in his spec.
3. Add F1-F7 to his tasks 511/513/524 (they change the scope of tasks not built yet); open F8, F11, F13 as small tasks (numbered from 540).
4. Timeline check: the capture layer by **Dec 11** is 7 days away and nothing is implemented. Agree what ships first (511 → 512/532 → 513/533) and who applies the migrations.
