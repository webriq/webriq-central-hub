# 563: Inline "Add subtask" row doesn't close on Escape

**Created:** 2026-12-05
**Priority:** LOW
**Type:** Bug fix (keyboard)
**Status:** Assigned to developer-2 (2026-12-05, standing auto-assign). Plan first.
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
