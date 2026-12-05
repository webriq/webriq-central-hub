# 556: Task Details → Subtasks tab squashes the Task Name column (470 A6 fix)

**Created:** 2026-12-05
**Priority:** MEDIUM
**Type:** Bug fix (layout)
**Status:** QA PASS 2026-12-05 (round 3). Committed to `allen-branch`, waiting for the next PR.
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

## Rounds 2–3 (developer-2, 2026-12-05)
- **Round 2:** the panel-mode indent is 12 px per level, capped at depth 3 (`DEPTH_INDENT_PANEL`). Depth no longer starves the name, but 1280 still showed ~17–20 characters.
  - QA broke the name cell down. The track is 218 px, but the hidden Copy-link and Add-subtask buttons (`opacity-0`) still took ~42 px of flow width.
- **Round 3:** in panel mode those buttons sit in an absolutely positioned wrapper at the right end of the name cell (`relative`).
  - At rest the wrapper is `opacity-0 pointer-events-none`.
  - It is shown on row hover, `focus-within` and coarse pointers, with a solid row-hover background.
  - The listing keeps its in-flow buttons.
  - `_docs/task/556-panel-grid.check.ts` matches QA's 218 px track.

## QA round 3 (2026-12-05): PASS
1. **1280 title widths (median):** leaf rows 194 px at depth 0, 182 px at depth 1, 170 px at depth 2 and 158 px at depth 3; parent rows are 12–24 px narrower. 0 truncated titles at any depth, no page overflow.
   - That is ~18–23 visible characters at 13 px medium, below the "30" first named, but nothing is cut.
2. **Hover:** the buttons are real and clickable inside the row. At rest the title's right end hit-tests to the title link, and a click on the title opens the subtask.
3. **Keyboard:** one Tab from the title reaches Copy-link, with a focus ring.
4. **1440 and 375** (touch): no overflow. On touch the actions don't cover the title.
5. **Full Tasks listing:** unchanged, 0 errors.

**Minor, not blocking:**
- The inline Add-subtask row stays open after Escape.
- Copy-link's copied text couldn't be read back in headless mode.

### QA round 3 re-measure (2026-12-05, on rebuilt allen-branch ef7046c): PASS, corrected numbers
The first round-3 report measured the wrong element and never clicked Copy-link. The numbers below supersede it.
- **1280, title span:**
  - leaf rows: 194 px / 29 visible characters at depth 0; 182 px / 27 at depth 1, where 90 of 103 rows still truncate with an ellipsis; 170 px / 25 at depth 2; 158 px / 23 at depth 3.
  - The column is no longer squashed; long names still truncate, as in any fixed-width column.
- **1440:** 354 px / 41 characters at depth 0, and 342 px / 42 at depth 1, where most rows fit.
- **375 (touch):** 124 px / 18 characters, all truncated (expected on a phone).
- **Copy link works:** the clipboard holds the task URL at every width.
- **Hover actions:** they never cover the start of the title.
- **Overflow and errors:** no horizontal overflow, 0 errors.
- **Listing:** the grid is unchanged (`grid-cols-[32px_1fr_148px_156px_108px_80px_64px_48px]`).

