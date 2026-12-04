# Test Plan — 516: Team Performance (2027 incentive scorecard)

**Date:** 2026-12-03 · **Owner:** QA Specialist · **Status:** PLAN, accepted by the Orchestrator. Nothing run yet.
**Sources:** spec + data audit (artifact `544f4de4…`), sprint plan (`46b96f5e…`), prototype (`ca6aba9a…`), CLAUDE.md.
**Companion files:** `516-score-fixtures.ts` (expected values for task 518) · `517-capture-layer-staging-walkthrough.md` (capture layer, before Jan 1).
**Decisions:** D1–D15 and rule details R1–R15 signed by the user on 2026-12-03 (spec version `1796287648-a95d`). Every case names the decision it reads. No QA rule question is open; see the mapping at the end.

## How each task is verified

| Task | Evidence QA signs | Where it runs |
|---|---|---|
| 511–514 capture layer | 517 walk-through, every row observed in SQL | staging, then production spot-check at G1 |
| 518 score lib | `score.check.ts` imports `516-score-fixtures.ts`, all green with `npx tsx` | local |
| 519 loaders + overview API | hand count vs API (§2), pagination (§6), test-data exclusion (§4) | staging |
| 520 permissions | matrix §3 against UI and API | local `pnpm dev` + per-role sessions (508 method) |
| 521, 526, 527, 530 UI | §9 a11y + 390px, light/dark, empty/loading/error states | Chrome, 1440 and 390 wide |
| 523 acceptance capture | §1.3–1.4 | staging |
| 533 on-hold reason (D12) | §1.2, 517 W6 | staging, before Dec 23 |
| 524 escalation | §5 pure fixtures + one staging cron run | local + staging |
| 525 spot-checks | §1.5 | staging |
| 529 snapshots, quarter history | §1.6, §7, §7b (daily snapshot) | staging |
| 517 | capture walk-through | staging, S0 by **Dec 11** |
| 522 | score fixtures against lib + API | S1 by **Dec 18** |
| 528 | full matrix rerun (permissions, RLS, test data, escalation, Cliq) | staging, S2 by **Dec 23** |
| 531 | **December dry run** (§2, §9) | production read-only, **Dec 28–29** |

Always: `npx tsc --noEmit` clean; `pnpm build` (with `--webpack`) once per gate.

## 1. Measures

Formulas and expected points are in `516-score-fixtures.ts`; this section covers what the **loaders** must count.
For each measure, QA builds a small labelled set on a staging test project (then flips `is_test` off on a
disposable staging copy for the count test, since test projects are excluded from scorecards) and checks the
item list on `/performance/[measure]` row by row.

### 1.1 On-time delivery (30) — D1 (revised, spec `1796289220-fb52`): every task and programme deliverable with a due date, the 14 Phase 1 checklist tasks, plus inbox tickets (D2)
- Counted in the quarter its **committed** date falls in (Manila date). An item due Mar 31 accepted Apr 1 is a late Q1 item, not a Q2 item.
- Committed = baseline + approved excused extensions. **R5:** on time is judged on the **first delivery to the client** (first submission), not the final acceptance, so rework doesn't also make it late. **R6:** an extension logged any time on the deadline's Manila date counts as before (23:59 Manila excused, 00:01 next day not; a UTC-date bug flips the second). All `ONTIME_ITEM_FIXTURES` rows: deadline-day delivery, R5 rework, R6 edges, internal reason, pending extension, chained extensions, second extension after the moved deadline.
- Still open when the quarter ends → late.
- **D2 (both measures):** every `inbox` ticket also counts here, against its **resolution** deadline. A ticket resolved late loses points in on-time and SLA (`D2_DOUBLE_EFFECT_FIXTURES`); a late first response alone is SLA-only. **R11:** its quarter is the one its resolution deadline falls in, as it stands at resolution (after pauses).
- Items: each task with a due date; each 120-day programme deliverable (`project_deliverables`) with a due date; the 14 Phase 1 checklist tasks, each due on Phase 1's committed date; inbox tickets. **Phases and the handover are not items** (nothing counted twice). Rolled up per client for display.
- A task completed late, reopened and done again is judged on its **first** completion; one first completed on time stays on time after a reopen (fixtures `task-late-reopened-redone`, `task-on-time-reopened-redone-late`).
- Checklist: done on Phase 1's committed date = on time, the day after = late. Checklist rows are on-time items but never counted as tasks elsewhere (task counts still use `excludingChecklist()`; the on-time loader adds them back on purpose — check it counts each of the 14 exactly once).
- A deliverable moved later with no reason (log-only) is judged against its original date (`deliverable-moved-without-reason`).
- Only **programme** deliverables (`source='programme'`) are items. Manual and Zoho-import deliverables are task groups whose tasks already count, so they are never items (`ONTIME_INCLUSION_FIXTURES`).
- **Subtasks (R17):** the lowest dated level counts. A task is an item if it has a due date and no dated task below it; a parent with dated subtasks is judged through them; an undated subtask is ignored and its dated parent counts (`SUBTASK_FIXTURES`: 2 dated subtasks → 2 items, only undated → the parent, mixed → the dated ones, nested grandchild, undated parent with a dated child).
- D14: programme deliverable and phase baselines are fixed at the first kickoff confirmation (532); running programmes are back-filled (R2). A programme never confirmed has no baseline: its items are not scored and appear as a "kickoff not confirmed" needs-attention item.
- **R8 + R17:** work with no committed due date is not scored for on-time; only **leaf** tasks (no subtasks) with no date and no dated ancestor are flagged for the process spot-check (§1.5), so flags mirror items one-to-one (a no-dates parent with 2 subtasks gives 2 flags, not 3). An undated subtask under a dated parent is not flagged. Test: an undated chain drawn in the sample fails the "required fields" line.
- Phase 1's committed date (for the checklist) comes from `project_phases` (`milestones` is a compat view over it, migration 160); reading it through either gives the same date.

### 1.2 SLA compliance (20)
- D11: SLA reads `inbox` only (not `tickets`). Statuses: `open`, `on_hold`, `escalated`, `closed`.
- **D12 (task 533):** putting a ticket `on_hold` requires a reason. Only `waiting_on_client` pauses the clock; `internal_blocker` (and any other reason) and `escalated` don't. Cases: on_hold with no reason → rejected (UI prompt can't be skipped; API 422); on_hold `internal_blocker` → clock runs (fixture `on-hold-internal-blocker-not-paused`); on_hold `waiting_on_client` → paused (fixture `waiting-on-client-paused`). Changing the reason while on hold: only the `waiting_on_client` part pauses.
- Met = response **and** resolution within the D3 target (Critical 1h/4h, High 4h/1d, Normal 1d/3d, Low 1d/5d) for the ticket's severity (D9 mapping: Zoho None/Minor/Major/Critical/Show stopper → Low/Normal/High/Critical). Each Zoho value maps; an unmapped value shows as an error row, never silently Normal.
- **R1 / 513 policy:** window 07:00–19:00 Mon–Fri Asia/Manila, `hr_holidays` skipped. Critical 60 / 240 `window_minutes`; High 240 `window_minutes` / 1 `business_days`; Normal 1 / 3 `business_days`; Low 1 / 5 `business_days`. Window minutes count only inside the window (18:30 Critical → response due 07:30 next business day); business days use business time B(t) (wall clock Mon–Fri, holidays skipped, 24h/day): due = B⁻¹(B(created) + N×24h + paused/closed business time), so Fri 22:00 + 1 → Mon 22:00, and a ticket created on a weekend/holiday counts from 00:00 of the next business day (Sat 10:00 + 1 → Tue 00:00; deadlines never run backwards: Fri 23:00 → Mon 23:00, Sat 01:00 → Tue 00:00). A pause adds the business time it covers (Mon 15:00 → Tue 11:00 = 20h; Fri 15:00 → Mon 11:00 = 20h). `SLA_DEADLINE_FIXTURES` (22) are the expected values for 519's `slaDeadline()`.
- `SLA_TICKET_FIXTURES` (Critical resolution, 4 window hours): reopened ticket **resumes** (R9), does not restart; only `waiting_on_client` holds are subtracted; a hold with no reason never pauses; a pause spanning 19:00 → 08:00 next day moves the due time by the 2 window hours it covers (Tue 08:00 → 10:00); exactly on target is met.
- First response = first **public staff** message in `inbox_messages` (stamped by trigger). Private notes, auto-acknowledgements and the client's own messages don't count. Once set, nothing overwrites it: today the Desk poll rewrites `first_response_at` on every run (`desk-ticket-poll/route.ts:344`), so test that a poll run after the stamp leaves it unchanged.
- **D13: first response is measured in the Hub Desk only.** Zoho Desk is deactivated and all replies come from the Hub, so there is no Zoho-only case and no Zoho check. The Desk poll and import never write `first_response_at`.
- Hub-created ticket with no severity resolves to a policy (513 acceptance) — test one.
- **R9:** a reopened ticket counts once, in the quarter of its final close.

### 1.3 First-pass acceptance (20)
- One outcome per exit from `for_client_approval`; first submission only (`submission_no = 1`).
- Rate = (accepted + minor) ÷ (all except new request). A "new request" removes the item from the denominator; all-new-request quarter → D7 full points (fixture).
- D4: a major correction with reason "not as instructed" fails first-pass **and** counts as rework — same event appears on both detail pages.
- 523: a **PM** moving work out of `for_client_approval` without an outcome gets 422 `acceptance_required` (task page, ticket page, list bulk action, MCP `update_task` / `update_task_status`). A **developer** is not blocked; the PM records the outcome later via `POST /api/performance/outcomes`, and until then the item shows under "Client outcomes not recorded".

### 1.4 Rework (10)
- Reworked = major correction with reason "not as instructed". "Client changed / forgot" counts nowhere; "new scope" creates a linked task.
- Denominator = deliverables submitted in the quarter. Zero reworked → 10, zero submitted → 10 (fixtures).

### 1.5 Process compliance (10)
- Draw on the 1st: sample = all of it below 10, else max(10, ceil(10%)) (D6; `SAMPLE_SIZE_FIXTURES`: 0→0, 7→7, 99→10, 101→11), deterministic order, from non-test, non-checklist rows. Run the draw twice for the same month → same sample (**R14**).
- Item passes only if every required line passes. An unreviewed item shows "to review" and counts as a **fail** at month close (**R7**). Undated work drawn in the sample fails the required-fields line (**R8**).
- D6 (revised, no QA reviewer role): the reviewer is a **PM or admin not on the project**. The assigned PM of that project gets 403 on the review API; a developer gets 403 (and no review button); a PM or admin not on the project succeeds.
- **R20:** a spot-check counts in the quarter it is drawn: Q1 = the Jan 1, Feb 1 and Mar 1 draws (Jan 1 samples December work); the Apr 1 draw (March work) counts in Q2 (`SPOT_CHECK_QUARTER_FIXTURES`). Check on the process page and in the quarter history.

### 1.6 Verified improvements (10)
- Verified needs wiki link, evidence, before/after number, verifier ≠ submitter. Each missing field → inline error, status unchanged.
- Counted in the quarter `verified_at` falls in (Manila). Zero → 0 points (not D7; fixture `improve-zero-is-zero`).

### 1.7 Totals and the 70 minimum
- Score = round(Σ unrounded points, 1), rounded once (approved; fixture `rounding-order`).
- **R4:** the "Below 70" state reads the displayed score; raw 69.98 shows 70.0 and is not below (fixtures `BELOW_70_FIXTURES`, `rounds-up-to-70`).
- No payout, pool or peso amount is computed or shown anywhere (D8); screens show when the quarter ends instead.
- Overview, measure page and quarter page show the same number for the same data.

## 2. Hand count (519, 531)
For each measure on staging, QA counts items with SQL (written in the run report) and compares to the API's numerator/denominator. Any difference is explained in the report or filed. **531, December dry run (Dec 28–29, production, read-only, with the user's go-ahead):** for every measure, hand-count December's items with SQL and compare with the dashboard's numerator, denominator and points; plus the §9 accessibility and 390px sweep on production. Every difference is explained in `_docs/testing/531-…` or filed before Jan 1.
- December data is partial: capture went live during S0, outcomes (523) and spot-checks (525) only in S1–S2. The dry run checks that the dashboard matches the hand count on the data that exists, not that December's score is meaningful. A measure with no December rows must show D7 "nothing due", not an error.
- R18 December trial: 531 compares the hand count with the **"Trial · December 2026"** numbers (December items only). Q4 2026 is not scored. Trial cases are in §7c.

## 3. Permissions (520, 526, 530)

Method: per-role sessions as in `_docs/testing/508-configurable-role-permissions.md` (minted only with the user's approval; restore the admin cookie after). Every row is checked in the **UI and the API**; hiding a button is not enough.

| Action / data | admin, super_admin | pm | developer | marketing, hr | client |
|---|---|---|---|---|---|
| See `/performance` + sidebar link (`nav.team_performance`) | yes | yes | **yes** | per catalog default | no (redirect/404) |
| Decide exception (D5): `POST /api/performance/exceptions/[id]/decision {approve\|acknowledge\|reject}` | yes | yes, except the project owner (403 `own_project`) and the PM who recorded the change (403 `own_change`); buttons hidden via `can_decide` | **no: buttons absent, API 403** | no | no |
| Record acceptance outcome (D5) | yes | project PM only | no | no | no |
| Review spot-check (`performance.spot_check`) | yes | yes, not on own project | no | no | no |
| Verify improvement (`performance.verify_improvement`) | yes, not own entry | yes, not own entry | per catalog | no | no |
| See quarter history | yes | yes | yes | per catalog default | no |
| **Payout, pool or peso amounts** (D8) | **never** | **never** | **never** | **never** | **never** |
| Per-person scores or rankings | never (slide 17) | never | never | never | never |

**R19, visibility of items (same totals for everyone):**
- With an admin session and a developer session on the same data (a developer assigned to project X but not project Y; both projects non-test): every measure's numerator, denominator, points and team score are identical in both API responses and on both pages.
- The developer's row list on `/performance/[measure]` shows only items from projects they can open, plus the line "N more items … counted but not listed", where N = admin rows − developer rows.
- R19 applies to **every page that lists items**: measure pages, needs-attention, escalations, exceptions, spot-checks. Leak check on each: grep the developer's JSON and HTML from every `/api/performance/*` call for project Y's task titles, display IDs, client name and UUIDs. Any match is a **defect**.
- Exceptions follow R19 too: an exception on a project a PM can't open is not listed for that PM; admins always see every exception.
  - "Project visible only to its owner PM": **N/A**. PM project scoping is out of scope; every PM opens every project. Only developers are limited, via `viewerProjectFilter()` (`src/lib/projects/access.ts`), so the R19 leak tests above are developer-session tests.
  - Constructible admin-only case instead: project owner = PM A, change recorded by PM B, and A and B are the only PMs on staging. A gets `own_project`, B gets `own_change`; the row shows to both with buttons hidden, and only an admin can decide it.
- A developer with no projects sees the totals and "N more items …" with no rows, not an error.

Payout check, for **every role including admin and super_admin**: grep the **HTML and every JSON response** on `/performance*` and `/api/performance/*` (and the Cliq messages, §8) for `₱`, `PHP`, `550000`, `550,000`, `payout`, `pool`, `pesos`, `pool_amount`. Expected: no match (the score, the 70 minimum and the quarter end date are allowed). Also grep `src/lib/scorecard/` and the new migrations for a payout/pool constant or column: none.

Catalog: Settings grid shows the S7 keys (confirm `performance.close_quarter` was dropped with the approval flow); changing developer `nav.team_performance` to none hides the link and the page (A9-style test from 508). Locked rules (own-project approval, own-entry verification) cannot be changed from the grid; there is no peso permission to grant.

## 4. Test-data exclusion
- Every scorecard loader, the overview API, snapshots, the escalation cron and the spot-check draw exclude `projects.is_test` / `customers.is_test` rows via `loadTestScope()` + `notInList()` — for **everyone, Test Users included** (CLAUDE.md: dashboards exclude test rows for all).
- Test: create a test project with 3 late tasks, 1 late deliverable, 1 reworked task, 1 SLA-missed ticket. Expected: overview numbers identical before and after, for an admin, a Test User admin and a developer. Escalations page and Cliq never show the test items; the spot-check draw never picks them.
- Code review: grep each new loader for `loadTestScope` and the `.not(…, "in", notInList(…))` filter on the right column (`project_id` vs `customer_id`). **R15:** test-project escalations go in-app to Test Users only, never Cliq; a non-Test-User gets none.

## 5. Escalation timing (524)

Pure fixtures (to add to 524's `.check.ts`; synthetic holiday set so they don't depend on the real calendar). "Business days left" = business days d with today < d ≤ due; "today" is the **Manila** date.

| # | Due | Holidays | Run at (Manila) | Expected |
|---|---|---|---|---|
| E1 | Fri 2027-01-15 | none | Wed 01-13 | High risk (Thu, Fri) |
| E2 | Fri 01-15 | none | Thu 01-14 | Critical |
| E3 | Fri 01-15 | Thu 01-14 | Wed 01-13 | Critical (only Fri left) |
| E4 | Fri 01-15 | Thu 01-14 | Tue 01-12 | High risk (Wed, Fri) |
| E5 | Mon 01-11 | none | Thu 01-07 | High risk (Fri, Mon; weekend skipped) |
| E6 | Mon 01-11 | none | Fri 01-08 | Critical |
| E7 | Fri 01-15 | none | Sat 01-16 | cron does not run; Mon 01-18 run → Overdue |
| E8 | Fri 01-15 | none | 2027-01-13T16:30Z (= Thu 01-14 00:30 Manila) | Critical; a UTC-date bug would say High |
| E9 | Fri 01-15, already in `ready_for_qa` | none | Thu 01-14 | no risk (in QA / client approval / closed clears risk) |
| E10 | Fri 01-15, excused extension to 01-22 approved Wed | none | Thu 01-14 | cleared, no alert |
| S1 | last activity Mon 01-11 | none | Wed 01-13 | Stale (Tue, Wed = 2, D10) |
| S1b | last activity Mon 01-11 | none | Tue 01-12 | not stale (1) |
| S2 | last activity Thu 01-07 | none | Mon 01-11 | Stale (Fri, Mon; weekend skipped) |
| S2b | last activity Thu 01-07 | none | Fri 01-08 | not stale (1) |
| S3 | last activity Thu 01-07 | Fri 01-08 | Mon 01-11 | not stale (Mon only) |
| S3b | last activity Thu 01-07 | Fri 01-08 | Tue 01-12 | Stale (Mon, Tue) |
| S4 | Stale on Wed 01-13, still no activity Thu 01-14 | none | Thu 01-14 | no second alert (one per level) |
| H1 | Mon 2026-12-28 | real: Dec 24–25 | Wed 12-23 | Critical (only Mon 28 left); ignoring holidays would give no alert |
| H2 | Mon 2026-12-28 | real | Tue 12-22 | High risk (Wed 23, Mon 28) |
| H3 | Mon 2027-01-04 | real: Dec 30–Jan 1 | Mon 12-28 | High risk (Tue 29, Mon Jan 4) |
| H4 | Mon 2027-01-04 | real | Tue 12-29 | Critical |
| H5 | — | real | Thu 12-24, Fri 12-25, Wed 12-30 … Fri 01-01 | cron does not run on holidays; no alerts those days |
| HS1 | last activity Wed 12-23 | real | Mon 12-28 | not stale (Mon only) |
| HS2 | last activity Wed 12-23 | real | Tue 12-29 | Stale |
| HS3 | last activity Tue 12-29 | real | Mon 01-04 | not stale; Tue 01-05 → Stale |

H-rows read the real `hr_holidays` rows (Dec 24, 25, 30, 31, Jan 1): check they exist on staging and production before 528/531; if one is missing, that is a finding, not something QA adds.

D10: stale = 2 business days with no time log, comment or status change; each of the three resets it.

**One alert per level:** run the cron twice on the same day → second run creates 0 notifications. High → Critical next day → exactly one new alert at Critical. Overdue sends the daily digest once per business day, not once per run. Level cleared then re-raised → alerts again, once (**R15**).
**All-hands (R10):** Critical ticket unresolved 2 **wall-clock** hours, any time of day → one Cliq dev post. Case: created Sat 22:00 Manila → fires Sun 00:00, not Monday.
**Recipients** match the ladder (assignee; + project PM; all PMs + Jun per S4 profile ID, verified before seeding); `notification_preferences` opt-outs respected for push/email, never for in-app.
**Cron auth:** no `x-cron-secret` and no session → 401; wrong secret → 401; pg_cron job reads URL/secret from Vault (grep the migration: no literal URL or secret).

## 6. RLS, migrations, pagination
- New tables (`status_events`, `deadline_changes`, `sla_policies`, `acceptance_reviews`, `spot_checks`, `spot_check_items`, `checklist_templates`, `improvements`, `scorecard_snapshots`): policies call `get_my_role()` / `get_my_customer_id()`, no inline role logic (grep the migrations).
- As client (anon key + client session): every new table returns 0 rows; insert/update refused.
- As developer: can read; cannot set `approved_by`/`approved_at`, `verified_by`, or `frozen` directly through PostgREST.
- `status_events`: no direct insert/update/delete for `authenticated`; rows only from triggers.
- `scorecard_snapshots` with `frozen = true`: update/delete refused for everyone including admin through the API; a rerun of the snapshot job leaves an ended quarter unchanged.
- Test rows: restrictive policy hides `status_events` / `deadline_changes` of test projects from non-Test Users (if the tables are covered by migration 181's pattern; confirm in 511/512 docs).
- Not applied yet: every new page/API degrades (42703 / PGRST205 → "not applied" state, not a 500), as 508 A12 did.
- Pagination: each loader loops `.range(from, from + 999)`. Staging check: seed 1,050 `status_events` in one quarter on a disposable non-test project; loader count = SQL `count(*)`.

## 7. Quarter history and snapshots (529, 530)
D15: a quarter stays **provisional for 5 business days** after it ends (Manila, `hr_holidays` skipped), then freezes automatically. No approval flow (D8). Page: `/performance/quarters`.
- **Daily snapshots** every calendar day, weekends included (Manila midnight); they replace the Monday rows. The trend reads snapshots, not a live recompute. Check: one row per day across a weekend and a holiday, none missing, none doubled on a re-run.
- Q1 window: Thu Apr 1, Fri Apr 2, Mon Apr 5, Tue Apr 6, Wed Apr 7; freezes Wed Apr 7 23:59:59 Manila. 518's `quarterPhase()` expected values: `QUARTER_PHASE_FIXTURES` (incl. Apr 1–2 as holidays → window Apr 5–9, so Apr 8 is still provisional).
- **Manila-midnight test:** a run at Apr 7 23:50 Manila (15:50Z) is still provisional; a run at Apr 8 00:05 Manila (Apr 7 16:05Z) is frozen. A UTC-date bug would freeze 8 hours late.
- Apr 1–7: the history page labels Q1 "provisional, disputes close Apr 7" (date computed, not hard-coded).
- On Apr 6, approve an extension that was pending on Mar 31 for a Q1 delivery: the item turns on time and the Q1 score goes up.
- On Apr 8, approve another pending Q1 extension: Q1 unchanged, the item stays late (pending at the freeze = not approved).
- Same for a late acceptance outcome or improvement verification: inside the window it updates Q1 if its date is in Q1; after the freeze, Q1 is unchanged.
- A holiday in the window (synthetic `hr_holidays` row on Mon Apr 5 on staging) moves the freeze to Thu Apr 8.
- Q2 is live from Apr 1; the overview shows Q2, with Q1 provisional on the history page.
- After the freeze: snapshot job re-run, and a direct PostgREST update/delete of a frozen row as admin: refused or no effect.
- History lists every quarter from Q1 2027 (seed two ended quarters on staging): newest first, each with its score and six measures, the current quarter marked live with its end date. A quarter with no data shows the D7 "nothing due" labels, not a missing row.
- Each screen shows when the current quarter ends (computed: Mar 31, Jun 30, Sep 30, Dec 31), never a payout.

## 7b. Live monitor (518, 521, 526; prototype `1796288158-9c6b`)
The monitor shows **today's live score**, not only the weekly trace.
- **Refresh ≤ 5 min:** on a disposable non-test staging project, resolve an inbox ticket past its resolution deadline at T. By T + 5 min the live score drops in SLA **and** on-time (D2). Check the open page without reloading, and after a reload. Record the time each update appears. Repeat with a task completed on time (score rises).
- **"Since yesterday" delta** = live score − yesterday's daily snapshot (Manila date):
  - Check at 00:30 Manila (16:30Z, the previous UTC date): "yesterday" is the Manila day just ended. A UTC bug would compare against the day before.
  - Yesterday's snapshot missing (job failed or not yet run): no delta shown, never a delta against 0.
  - First day of a quarter (Apr 1): delta hidden, "New quarter" shown (scores aren't comparable across quarters). Apr 2 compares with Apr 1.
  - Monday compares with Sunday's snapshot. Case: a ticket resolved late on Saturday changes Sunday's snapshot, so Monday's delta must use Sunday, not Friday.
- **Pause:** the trace stays drawn (not blanked), the sweep stops, and `aria-pressed="true"`. The score and delta still refresh while paused; only the animation stops (test: resolve a late ticket while paused, the number updates within 5 min).
- **Reduced motion** (DevTools: emulate `prefers-reduced-motion: reduce`): the trace is static, with no sweep or pulse; the score, state and delta are still visible.
- **Canvas `aria-label`** states the score and state, for example "Team score 87.4, Watch". It changes when the score refreshes. The state is also visible as text and icon, not colour alone.
- The live score excludes test data (§4) and uses the same rounding as §1.7 (R4).

## 7c. December trial and the Jan 1 switch (R18)
- Before Jan 1 (Manila), every `/performance*` page and the monitor show **"Trial · December 2026"** as visible text (not colour only), at 1440 and 390px. The API marks the period as trial.
- The trial counts December 2026 items only (committed date / resolution deadline in December, Manila). Items due in November or January are not in it.
- Quarter history (`/performance/quarters`) never lists Q4 2026 or the trial, before or after Jan 1. No snapshot row for the trial is marked frozen or quarterly.
- **Jan 1 switch** at 00:00 Manila (= Dec 31 16:00Z): at Dec 31 23:55 Manila (15:55Z) the dashboard still shows the trial; at Jan 1 00:05 Manila (16:05Z) it shows Q1 2027 with the delta hidden and "New quarter" shown. A UTC bug would switch 8 hours late.
  - How: the period choice is a pure `periodFor(now)` in 518's score lib; the routes only pass `new Date()`. `PERIOD_FIXTURES` hold the expected values (Dec 31 15:55Z trial vs 16:05Z Q1 2027, Mar 31 15:59:59Z vs 16:00Z, the Dec 1 Manila start). In 531, code-review that every `/performance` route and the monitor get the period only from `periodFor`; only if one doesn't, ask for a read-only production look at 00:05 Manila on Jan 1.
- After the switch, December's items don't appear in any Q1 2027 count, and the trial view is gone (or reachable only by explicit link, if UI/UX keeps it; record which).
- No escalation, digest or Cliq text calls the trial a quarter or shows a trial score as final.

## 8. Cliq dry run (524, S3)
- **Never against the real team channel.** Use a sandbox channel webhook set only in the local/staging env, with the user's approval.
- Flag off (today `CLIQ_NOTIFICATIONS_ENABLED = false` in `src/lib/zoho/index.ts`; S3 moves it to an env flag): cron runs, in-app alerts created, zero HTTP calls to Cliq.
- Flag on, sandbox URL: one message per new Critical / Overdue / all-hands; text has item ID, project, due date, level; no payout/pool/peso text, no per-person score; no test-project items.
- Bad URL / 500 from Cliq: cron still completes, in-app alerts still written, error logged once (`[cliq] notification failed`).
- `dev` channel used for all-hands only.

## 9. Accessibility and 390px (521, 526, 527, 530; 531 sweep on production Dec 28–29)
At **1440 and 390** wide, light theme (the Hub shell is light only; check dark too only if a v2 page has an `isDark` variant), on every `/performance*` page. Run per UI task on staging, then once more in 531 on production with real December data (read-only; as the user's own admin session plus one developer session, only with the user's go-ahead):
- No horizontal page scroll at 390; wide tables scroll inside their panel; monitor stacks (readout, trace, channels in 2 columns).
- Keyboard only: every link, row (`Enter`/`Space` on measure rows), segmented control, approve/reject and pass/fail toggle reachable with a visible focus ring; no `<div onClick>`.
- Monitor: pause button has `aria-label` + `aria-pressed`; pause stops only the animation (trace stays, data keeps refreshing); `prefers-reduced-motion` shows a static trace; the canvas `aria-label` states the live score and state; the "since yesterday" delta and "New quarter" label are text, not colour only (§7b).
- State never by colour alone: Stable/Watch/At risk/Below 70 carry icon + text; channel "Full/Short/Low" text; escalation pills have text.
- Contrast: monitor greens/ambers/reds on navy and pills on white/dark ≥ 4.5:1 for text (check with DevTools).
- Empty, loading and error states on every async section (escalations "Nothing at this level", improvements empty, API failure → inline error, not a blank card).
- Recharts loaded via `next/dynamic` with `ssr: false` (grep).
- Screenshots of each page at both widths and themes attached to the run report.

## QA rule questions: all answered (spec "Rule details", 2026-12-03)

| QA question | Answer | Where it's tested |
|---|---|---|
| Q1(a) raw vs displayed score at 70 | R4: displayed decides | §1.7, `rounds-up-to-70` |
| Q1(b) payout base | D8: no payout in the Hub | §3 grep |
| Q2 extension logged on the deadline day | R6: counts as before, any time that Manila date | §1.1, R6 fixtures (23:59 vs 00:01) |
| Q3 empty sample / unreviewed item | D7 full points; R7 unreviewed = fail | §1.5 |
| Q4 work with no due date | R8: not scored for on-time; process spot-check failure | §1.1, §1.5 |
| Q5 reopened ticket's quarter | R9: quarter of final close, clock resumes | §1.2 |
| Q6 repeatable draw | R14 | §1.5 |
| Q7 / Q8 test-project alerts, re-alerts | R15 | §4, §5 |
| Q9 all-hands clock | R10: wall clock | §5 |
| Q10 pending exceptions at quarter end | D15 | §7 |
| Q11 SLA window | R1: 07:00–19:00, units per 513 | §1.2, `SLA_DEADLINE_FIXTURES` |
| Q12 reworked item's on-time date | R5: first delivery to the client | §1.1, `rework-judged-on-first-delivery` |
| Q13 pause pushes deadline past quarter end | R11: deadline as it stands at resolution | §1.1 |

Backend's `slaDeadline()` definition (pauses on business-day targets, weekend creation) is agreed and in the fixtures.
