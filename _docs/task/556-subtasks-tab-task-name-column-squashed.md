# 556: Task Details → Subtasks tab squashes the Task Name column (470 A6 fix)

**Created:** 2026-12-05
**Priority:** MEDIUM
**Type:** Bug fix (layout)
**Status:** Assigned to developer-2 (2026-12-05). Cause not found yet: the min-width theory was rejected (QA measured a 1175 px container). Waiting on QA's 5 DOM measurements (local :3100, T0096 → Subtasks tab) before a fix.
**Source:** Testing-backlog QA of 470, 2026-12-05: A6 FAIL.

## Facts
- The Subtasks tab on Task Details reuses the Tasks listing's table (`TaskRow`/header from 470) inside the narrower Task Details column.
- At 1440 the titles show as "T…", "Pl…", "Q…", and the last (hours) column is clipped at the card edge. At 1280 the name links are 23–34 px wide.
- The table's scrollWidth equals its clientWidth, so there's no horizontal scroll inside the card. There is no page-level overflow.
- Repro: /projects/stackshift-i/EBCF8330-PROJ-02/tasks/EBCF833002-T0096 → Subtasks tab (168 subtasks, 3 levels), at 1280 or 1440.
- Not yet known whether it came with 470 or with a later listing change (487 rework). Check `git log` on the shared table parts.

## Change
- Make the Task Name column usable in the panel. Two options:
  - a smaller column set in panel mode (e.g. drop or narrow the less important columns);
  - a min-width on the table plus `overflow-x-auto` on its wrapper.

  Recommend one in the plan. The Tasks listing itself must not change.
- Keep the 470 caps (file line limits) and the shared parts.

## Pass criteria
- At 1280 and 1440, subtask titles show at least ~30 characters before truncating, and no column is clipped. At 768 and 375, the panel is usable: scroll inside the card, no page overflow.
- The Tasks listing is pixel-identical before and after.
- `task-sort` check, tsc and the webpack build pass. Look-only checks.

## Implementation (developer-2, 2026-12-05)
- **Cause** (QA's DOM measurements): the Subtasks tab reused the listing's fixed tracks (`32 128 148 156 108 80 64 48`), so Task Name was a hard ~128 px. The 880 px table also overflowed the 594–754 px panel.
- **Fix:** a panel column set `TASK_GRID_PANEL = grid-cols-[32px_minmax(0,1fr)_120px_28px_92px_40px]`: checkbox, name, status, assignee avatar, due, timer.
  - Priority and Hours are dropped in panel mode.
  - The assignee is a read-only initials avatar, with the full name in `title` and `aria-label`, or "Unassigned". Allen OK'd losing inline assignee editing on this tab on 2026-12-05.
  - It is selected by a `panel` prop; the Tasks listing is unchanged.
  - The table wrapper is `min-w-134`.

## QA round 1 (2026-12-05): FAIL on one point
- **Passes:**
  - at 1440, titles show in full;
  - the columns and avatar are correct;
  - 375 has no page overflow;
  - the listing is unchanged;
  - 0 errors.
- **Miss:** at 1280 (634 px panel), nested rows lose ~18–24 px per level to indentation, so deep subtask names are ~17–20 characters. Returned to developer-2 to reduce the panel-mode indent and/or narrow Status.
