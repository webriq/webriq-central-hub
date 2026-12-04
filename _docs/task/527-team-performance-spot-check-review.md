# 527: Spot-check review page

**Created:** 2026-12-03
**Priority:** HIGH (laid out in Sprint 1, finished in Sprint 2 by Dec 23; first real check is February for January)
**Type:** feature (UI)
**Owner:** UI/UX Expert · reviewed by Orchestrator
**Depends on:** 525 (spot-check tables, template, monthly draw, process loader), 521 (shell, nav)
**Status:** DRAFT. **API confirmed by Backend 2026-12-03** (docs 518/519/512/523/524/525/529); differences folded in below. No code until approved.

---

## Overview

Process compliance (10 points) comes from a monthly spot-check. On the 1st, 525 draws a repeatable sample of last month's closed work: 10 items or 10%, whichever is larger (D6, R14). A reviewer marks each checklist line pass or fail. An item passes only if every line passes. Unreviewed items count as failed (R7). This page is where the review happens.

## Requirements

1. **Route:** `/performance/spot-checks`, which opens the current review month. A month picker (`?month=2027-02`) shows earlier months read-only once they're closed.
2. **Header:**
   - "Spot-check · February 2027"
   - "N items drawn from January's closed work on Feb 1 · due <due_on>". `due_on` always comes from the API (draw date + 8 business days, e.g. Feb 11; R20, final). Spot-checks count in the quarter they're drawn (R20), so the header adds "Counts toward Q1 2027" from the API's quarter key. Never hard-code it
   - the reviewer rule: "Reviewer: a PM or admin not on the project"
   - progress: "4 of 10 reviewed · 3 passing"
   - the rule line: "An item passes only if every line passes. Items not reviewed by the due date count as failed."
3. **One row per item** (disclosure, `<details>`):
   - summary shows the status pill (To review / Pass / Fail, always with text), ID in mono, work type and project;
   - expanded shows the checklist lines from the template for that work type (S6), each with a Pass / Fail toggle (`aria-pressed`, a group labelled by the line);
   - an optional note per item, required when any line fails ("What was missing?");
   - a link to the item.
4. **Missing-date flags (R8/R17):** items the loader flagged (e.g. a task with no due date) show a warning line, "No due date was set; counts as a process fail", with the line pre-marked Fail. The reviewer can't flip it.
5. **Who can mark:** the reviewer rule (D6, updated: a PM or admin not on that project; the Hub has no QA role) is enforced by the API, which hard-codes it as a locked rule. Developers can view the page but not mark; their toggles are hidden and the header says "PMs and admins not on the project mark spot-checks." For items on the viewer's own project, the toggles are disabled and the item says "You're on this project, so another reviewer marks it."
6. **Saving:** each toggle saves on click (PATCH), with an inline spinner on the toggle and an inline error that reverts the toggle on failure. No page-level Save button.
7. **After the due date:** the month locks read-only. Unreviewed items show "Not reviewed · counted as fail".
8. **Empty state:** before the first draw (no month yet), show an icon and "The first spot-check is drawn on Feb 1 from January's work."
8a. **Visibility (R19):** the item list shows only items from projects the viewer can open. When `hidden_count > 0`, a muted line under the list reads "N more sampled items from projects you can't open." The header's progress ("4 of 10 reviewed · 3 passing") uses the API's whole-sample `total` / `reviewed` / `passing`, so it's the same for everyone. If a viewer sees none of the items, the empty state reads "This month's sample is from projects you can't open. Another reviewer marks it." In practice only developers get a non-zero `hidden_count` (PMs and admins see every project), and developers don't mark.
9. **Overview link:** 521's "Waiting on a decision" line links here.
10. **390px:** toggles stay on one line under each label, with 44px targets.

## API (proposal for 525)

```jsonc
// GET /api/performance/spot-checks?month=2027-02
{ "month": "2027-02", "quarter": "2027-Q1", "source_month": "2027-01", "drawn_on": "2027-02-01", "due_on": "2027-02-11", "locked": false,
  "total": 10, "reviewed": 4, "passing": 3,   // whole sample, same for every viewer (confirmed in 525)
  "hidden_count": 0,
  "items": [ { "id": "uuid", "entity_type": "task", "entity_id": "uuid", "display_id": "TSK-1044",
               "work_type": "StackShift I build", "project": "Pinecrest Outdoors", "href": "/…",
               "can_mark": true, "blocked_reason": null | "own_project" | "not_reviewer",
               "lines": [ { "key": "required_fields", "label": "Required fields filled (estimate, due date, assignee)",
                            "result": "pass" | "fail" | null, "auto": false, "auto_reason": null } ],
               "note": null, "result": "pass" | "fail" | "to_review" } ] }
// PATCH /api/performance/spot-checks/items/[id]  { "line": "required_fields", "result": "pass" | "fail" } | { "note": "…" }
//   403 own_project | not_reviewer (anyone not pm/admin/super_admin; hard-coded, confirmed in 525) · 409 locked · 422 note_required (any fail without a note, checked when the last line is marked)
```

## Reuse

- `SectionCard`.
- Hand-rolled pills.
- Native `<details>`.
- The toggle pattern from the prototype (pressed-state buttons, not checkboxes, because there are three states: unset, pass, fail).

## Out of Scope

The draw, the templates and the scoring (525); editing templates (seeded by S6).

## Acceptance Criteria

1. The current month opens with the header, progress and rule lines; past months are read-only.
2. Marking a line saves immediately. A failure reverts the toggle and shows the error inline. The item's status pill updates when all its lines are set.
3. Any fail requires a note before the item counts as reviewed.
4. On items from the reviewer's own project, the toggles are disabled with the reason. A forced PATCH returns 403, shown inline.
5. Auto-failed (missing-date) lines show their reason and can't be changed.
6. After the due date the page is read-only, and unreviewed items read "Not reviewed · counted as fail".
7. Keyboard: Tab through the items, Enter/Space opens one and toggles its lines. Screen readers hear "<line>: Pass, pressed".
8. 390px: no overflow, 44px toggles.

## Verification

`npx tsc --noEmit`; browser at 1440 and 390 with two PMs (one on the sampled project, one not); QA 528 checks the reviewer rule.
