# 563: Inline "Add subtask" row doesn't close on Escape

**Created:** 2026-12-05
**Priority:** LOW
**Type:** Bug fix (keyboard)
**Status:** QA PASS 2026-12-05 (round 2). Committed to `allen-branch`, waiting for the next PR.
**Source:** QA of 556 round 3 (2026-12-05). On Task Details → Subtasks, opening the inline Add-subtask row and pressing Escape leaves the row open, with its input still focused.

## Change
- Escape in the inline Add-subtask input closes the row without saving and returns focus to the button that opened it.
- Check the same inline row in the full Tasks listing (per-row "Add subtask", task 467), and fix it there too if it shares the code.
- If a title is already typed, Escape still discards it. Say in the plan if you'd rather confirm first.

## Pass criteria
- Escape closes the row on the Subtasks tab and in the Tasks listing, nothing is saved, and focus returns to the trigger.
- Enter still saves as before (by code read; no production writes).
- `tsc` and the webpack build pass.

## Correction (developer-2, 2026-12-05)
There is no inline row. "Add subtask" on the Subtasks tab and in the Tasks listing (467) opens the **shared `CreateTaskModal`** ("New Subtask"). It had no Escape handling, no focus return and no `role="dialog"`. The fix is in that one file, so it applies to all 5 callers: `_task-subtasks.tsx` (Subtasks tab), `_project-detail.tsx` ×2 (New Task, and New Subtask from the listing), `_status-report/_status-report-new-task.tsx`, and `components/hub/pm-tabs/tasks-tab.tsx`.

## Implementation (2026-12-05, plan approved)
- `_create-task-modal.tsx`: `role="dialog"`, `aria-modal`, `aria-labelledby` (h2 id); the dialog root's `onKeyDown` calls `onClose()` on Escape through `shouldCloseOnEscape()`. Focus returns to the opener, captured during first render (before the title's `autoFocus`) and restored on unmount only if still connected. No Tab trap. A typed title is discarded.
- New `_modal-escape.ts`: Escape closes only when the event is not `defaultPrevented`, nothing is uploading or saving, and no picker popup is open (`[data-popover-root]` exists).
- **Popup guards verified:** SearchableSelect, AssigneeMultiSelect and DateTimeFieldPicker close on a *document* Escape listener that runs after the React handler and doesn't preventDefault, so the `data-popover-root` check is what stops a double close. The Tiptap mention suggestion returns true on Escape (ProseMirror preventDefault), covered by `defaultPrevented`. The description editor doesn't use the mention extension.
- Check: `npx tsx _docs/task/563-escape.check.ts` (10/10).

## Round 2 (developer-2, 2026-12-05)
- **Round 1 failure:** after Escape closed a picker, focus fell to `<body>`, so the second Escape never reached the dialog.
- **Fix, part 1:** `restoreFocusToTrigger(panel, trigger)` (`_modal-escape.ts`) runs at the top of every picker's `close()`: `_assignee-multi-select`, `_searchable-select`, and `_datetime-field-picker`, which gets a new `close()`. It refocuses the trigger only when focus was inside the panel or on body, so a user who moved focus to another field keeps it.
- **Fix, part 2:** the popup guard is scoped to the dialog. `dialogHasOpenPopup()` looks for a trigger inside the dialog with `aria-haspopup` and `aria-expanded="true"`. The date trigger gains `aria-haspopup="dialog"` and `aria-expanded`.
- **Wider effect:** these pickers are shared (desk tickets, the new-ticket and thread-to-project modals, ticket detail, the time-logs tab, task rows and the create-ticket modal). All of them now return focus to the trigger on close; the change is purely additive.

## QA (2026-12-05)
- **Round 1: FAIL** on the two-Escape path with a picker open. All else passed: Escape closes, focus returns, a typed title is discarded, the aria attributes are set, Enter doesn't submit, 0 errors.
- **Round 2: PASS.**
  - For Assignees, Status, Task list, Start date and Due date: the 1st Escape closes the popup and focuses its trigger inside the dialog, and the 2nd closes the modal and returns focus to the opener (real mouse click).
  - A click into another field keeps focus there.
  - An unrelated popover no longer blocks Escape.
  - 0 errors.
  - Not live-checked: a picker outside the modal (no trigger visible at rest). It uses the same `close()` path, verified by code read.

