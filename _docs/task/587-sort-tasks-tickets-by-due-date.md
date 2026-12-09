# 587: Sort tasks and tickets by Due Date (Quick Links › Tasks, Desk › Tickets, project Tasks/Tickets tabs)

**Created:** 2026-12-08
**Priority:** MEDIUM
**Type:** enhancement
**Recommended Tier:** balanced
**Status:** Testing

---

## Overview

PMs want to order work by due date everywhere they look at tasks and tickets.

- **Quick Links › Tasks** (`/dashboard/tasks`) and **Desk › Tickets** (`/desk/tickets`) are server-paginated and always ordered `created_at DESC`; neither has a sort control. Quick Links no longer has its own Tickets entry (task 534 removed it as a duplicate of Desk › Tickets), so Desk › Tickets is the tickets target — decided with the user 2026-12-08.
- **Project Tasks / Tickets tabs** already offer "Due date (soonest/latest)" (toolbar `SortSelect` + clickable `Due Date` header), but:
  1. `due_date` *desc* puts undated items **first** (`(a.due_date ?? "9999")` × sign flips nulls to the top).
  2. The Tasks tab sorts **inside each Phase › Task list group** only, so "soonest" is not a global order.

Decisions (user, 2026-12-08): fix nulls-last in both directions **and** render the Tasks tab as one flat list while sorted by due date; Quick Links pages get a **clickable "Due date" column header** (soonest → latest → default), kept in the URL as `?sort=`.

## Requirements

- [ ] **R1 — Nulls last, both directions.** Any due-date sort (client or server) places items with no due date after all dated items, for both soonest and latest. Applies to `sortTasks()` (project Tasks tab + Subtasks tab) and the project Tickets list sort.
- [ ] **R2 — Tasks tab flat list on due-date sort.** When the project Tasks tab's sort key is `due_date`, the List view renders root tasks (depth 0) as one flat, globally ordered list — no Phase / Task-list sections. Subtasks stay nested and expandable under their parent (children sorted by the same key). Every other sort key keeps today's grouped tree unchanged.
- [ ] **R3 — Flat mode behaviour.** In flat mode: drag-and-drop is disabled (no drag handles, no group/phase drop zones); row checkboxes + bulk delete still work; the row menu (Open / Add subtask / Move… / Delete) still works; the "+ Add task" group affordances are hidden (no groups shown). Switching back to another sort restores the grouped tree and collapse state.
- [ ] **R4 — Quick Links › Tasks.** `/dashboard/tasks` accepts `?sort=due_asc|due_desc` (absent = today's `created_at DESC`). Server orders by `due_date` (nulls last), tie-break `created_at DESC`. The `Due date` `<th>` becomes a button: click cycles default → `due_asc` → `due_desc` → default, shows ▲/▼ when active, and resets `page` to 1. Other params (search, due/assignee/project filters, pageSize) are preserved.
- [ ] **R5 — Desk › Tickets.** Same `?sort=` contract on `/desk/tickets`. Server orders by `due_date` (nulls last) then `due_time` (nulls last, same direction), tie-break `created_at DESC`. The `Due date` header span in `_filed-issues-table.tsx` becomes the same cycling button. The Origin counts are unaffected (they don't order).
- [ ] **R6 — Invalid `sort` values** are ignored (treated as default); no error.
- [ ] **R7 — Accessibility.** Header sort buttons are `<button type="button">` with visible focus ring, `aria-sort` on the column header cell (`ascending` / `descending` / `none`), and an `aria-label` such as "Sort by due date". The arrow is not the only indicator (aria-sort + label).

## Out of Scope / Must-Not-Change

- No other new sort keys on Quick Links / Desk pages (title, status, priority, severity…) — only Due date.
- No changes to Board or Calendar views, Desk › Inbox, the Dev Dashboard, Time Logs, or the legacy `/projects/legacy/*` beyond what the shared components carry automatically (they share `_shared/`, which is fine).
- Do not change filter semantics (`applyListFilters`, Due date filter) or pagination size handling.
- Do not change the default orders (Tasks tab default stays `status asc`; Quick Links / Desk default stays `created_at DESC`).
- No migration, no API route changes — these are page server components + client components only.
- Do not persist the sort per user (URL only on Quick Links/Desk; component state on project tabs, as today).
- Checklist rows stay excluded on `/dashboard/tasks` (keep the `excludingChecklist()` wrapper intact).

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `src/lib/tasks/task-sort.ts` | Modify | R1: nulls-last for `due_date` regardless of `dir`; export a small `compareDueDate(a, b, dir)` helper reused by tickets. |
| `src/app/(hub)/projects/_shared/_ticket-list-view.tsx` | Modify | R1: use the nulls-last comparator for `due_date`. |
| `src/app/(hub)/projects/_shared/_list-view.tsx` | Modify | R2/R3: flat render path when `p.sortKey === "due_date"`. |
| `src/lib/list-filters/sort.ts` | Create | R4–R6: `SORT_PARAM = "sort"`, `type DueSort = "due_asc" \| "due_desc"`, `parseDueSort(raw)`, `nextDueSort(current)` (default → asc → desc → default). Pure, shared by both pages. |
| `src/components/list-filters/due-sort-header.tsx` | Create | R4/R5/R7: client button that reads `useSearchParams()`, computes the next value, `router.push`es with `page` removed; renders label + ▲/▼. Shared by the two pages (lives in `src/components/` because it is shared). |
| `src/app/(hub)/dashboard/tasks/page.tsx` | Modify | R4: read `params.sort`, switch `.order(...)`. |
| `src/app/(hub)/dashboard/tasks/_all-tasks-index.tsx` | Modify | R4/R7: render `DueSortHeader` inside the `Due date` `<th>` (+ `aria-sort`). |
| `src/app/(hub)/desk/tickets/page.tsx` | Modify | R5: read `params.sort`, switch `.order(...)` on `issuesQuery`. |
| `src/app/(hub)/desk/tickets/_filed-issues-table.tsx` | Modify | R5/R7: replace the `Due date` header span with `DueSortHeader` (same typography classes). |
| `_docs/task/587-due-sort.check.ts` | Create | Pure-logic check (run with `npx tsx`) for `sortTasks` nulls-last + `parseDueSort`/`nextDueSort`. |

## Code Context

### `src/lib/tasks/task-sort.ts` — the nulls bug

```ts
const sign = dir === "asc" ? 1 : -1;
...
else if (key === "due_date") cmp = (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999");
return cmp * sign;   // desc flips "9999" (no date) to the top
```

Fix: handle `due_date` before applying `sign` — if exactly one side is null return `a null ? 1 : -1` (unsigned); if both null return 0; otherwise `a.due_date.localeCompare(b.due_date) * sign`. `sortTasks` is also used by `_task-subtasks.tsx` (Subtasks tab) — that benefits automatically.

### `src/app/(hub)/projects/_shared/_ticket-list-view.tsx` (≈ line 108)

```ts
const dir = sortDir === "asc" ? 1 : -1;
const sorted = [...tickets].sort((a, b) => {
  ...
  else if (sortKey === "due_date") cmp = (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999");
```

Same bug; already a flat list (no grouping), so only R1 applies. Reuse the exported comparator.

### `src/app/(hub)/projects/_shared/_list-view.tsx` — grouping

```ts
const phases = useMemo(
  () => buildPhases(tasks, tasklists, milestones, (list) => sortTaskList(list, p.sortKey, p.sortDir, normalizeStatus)),
  [tasks, tasklists, milestones, p.sortKey, p.sortDir],
);
...
const d = useListDnd({ ..., manual: p.sortKey === "position", onManualSort: p.onManualSort });
...
{phases.map((ph) => { /* PhaseSection > TasklistGroup > renderRows(g.tasks) */ })}
```

- `renderRows(list, depth)` already renders a task + its expanded children (`children.get(t.id)`); in flat mode call `renderRows(flatRoots)` where `flatRoots = sortTaskList(tasks.filter(t => !t.parent_task_id && t.depth === 0), "due_date", p.sortDir, normalizeStatus)` (same root predicate as `buildPhases` in `_tasks/_task-tree.ts:103`).
- Children in `renderRows` come from `childrenMap(tasks)` — check whether that map is already ordered; if not, sort kids with `sortTaskList` in flat mode so subtasks also follow due-date order.
- Keep the `DndContext` wrapper (hooks must not be conditional) but in flat mode pass `handle={undefined}` / no drop zones, and do not render `TasklistGroup`/`PhaseSection`. `useListSelection` and `BulkDeleteBar` stay.
- `dragging`/`drop` props on `TaskRow` → `false`/`null` in flat mode.
- `_list-view.tsx` is 222 lines; if the flat branch pushes it well past ~250, extract a page-scoped `_tasks/_flat-task-list.tsx` (per `nextjs-file-length-best-practices.md`).

### `src/app/(hub)/projects/_shared/_tasks/_task-options.ts` — existing options (unchanged)

```ts
{ value: "due_soonest", label: "Due date (soonest)", key: "due_date", dir: "asc" },
{ value: "due_latest",  label: "Due date (latest)",  key: "due_date", dir: "desc" },
```

### `src/app/(hub)/dashboard/tasks/page.tsx` — current order

```ts
const { data, count, error } = await excludingChecklist((exclude) => {
  let query = supabase.from("tasks").select("…, due_date, created_at, …", { count: "exact" });
  ...
  query = applyListFilters(query, listFilters, { today });
  return query.order("created_at", { ascending: false }).range(from, to);
});
```

New: `const dueSort = parseDueSort(params.sort);` then
`dueSort ? query.order("due_date", { ascending: dueSort === "due_asc", nullsFirst: false }).order("created_at", { ascending: false }) : query.order("created_at", { ascending: false })`. Add `sort?: string` to the `searchParams` type.

### `src/app/(hub)/desk/tickets/page.tsx` (≈ line 131)

```ts
const issuesQuery = applyTicketFilters(supabase.from("tickets").select("… due_date, due_time, created_at …", { count: "exact" }))
  .order("created_at", { ascending: false });
```

New: with `dueSort`, `.order("due_date", { ascending, nullsFirst: false }).order("due_time", { ascending, nullsFirst: false }).order("created_at", { ascending: false })`.

### `src/app/(hub)/dashboard/tasks/_all-tasks-index.tsx` (≈ line 275) — header

```tsx
const TH_CLASS = "sticky top-0 z-10 bg-[#F9FAFD] shadow-[inset_0_-1px_0_#E2E7F2] px-4 py-2.5 font-semibold text-[#5F6A88] text-[11px] uppercase tracking-wide";
...
<th className={TH_CLASS}>Due date</th>
```

Already uses `useSearchParams()`; `paramsKey` reset logic means a sort change scrolls to top like other param changes.

### `src/app/(hub)/desk/tickets/_filed-issues-table.tsx` (≈ line 126) — header (div grid, not a table)

```tsx
<span className="text-[9.5px] font-bold uppercase tracking-[0.09em] text-[#5F6A88]">Due date</span>
```

Wrap in an element with `role="columnheader"` + `aria-sort`, or put `aria-sort` on the button's wrapper; keep identical typography so the grid columns don't shift. `DueSortHeader` should accept a `className` for the label typography of each page.

### Header visual precedent — `_task-table-parts.tsx`

```tsx
function SortHeader({ label, active, dir, onClick }) {
  return (
    <button onClick={onClick} className={cn(HEADER_LABEL, "hover:text-[#0B1533] cursor-pointer transition-colors")}>
      {label}
      {active && <span className="text-[9px]">{dir === "asc" ? "▲" : "▼"}</span>}
    </button>
  );
}
```

Match this look (▲/▼, hover darken). Add `type="button"` and a focus ring (`focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 rounded`).

### URL push pattern

Both index components already build URLs from `useSearchParams()` for search/filters (`_filed-issues-index.tsx` uses `useRouter`). `DueSortHeader`: `const next = new URLSearchParams(searchParams); next.delete("page"); nextValue ? next.set("sort", nextValue) : next.delete("sort"); router.push(\`?${next}\`)` — `window.location` not needed.

## Implementation Steps

1. `task-sort.ts`: add exported `compareDueDate(a: string | null, b: string | null, dir: SortDir): number` (nulls last always); use it in `sortTasks` for `due_date` and return it unsigned (don't multiply by `sign` again).
2. `_ticket-list-view.tsx`: use `compareDueDate` for the `due_date` branch (bypass the trailing `* dir`).
3. `_list-view.tsx`: add `const flat = p.sortKey === "due_date";` compute `flatRoots` via `useMemo`; render flat rows (no PhaseSection/TasklistGroup, no handles, no drop zones) when `flat`; keep grouped path untouched otherwise. Sort kids in flat mode if `childrenMap` isn't ordered. Verify the empty state still shows when filters leave 0 tasks.
4. Create `src/lib/list-filters/sort.ts` (pure helpers).
5. Create `src/components/list-filters/due-sort-header.tsx` (`"use client"`, `useRouter`/`useSearchParams`, props `{ label?: string; className?: string }`).
6. `/dashboard/tasks/page.tsx` + `_all-tasks-index.tsx`: wire `sort` param + header (`aria-sort` on the `<th>`).
7. `/desk/tickets/page.tsx` + `_filed-issues-table.tsx`: wire `sort` param + header.
8. Write `_docs/task/587-due-sort.check.ts` and run it.
9. `npx tsc --noEmit`; browser acceptance pass.

## Acceptance Criteria

- [ ] Project Tasks tab, "Due date (soonest)": one flat list, earliest due first, undated last; no phase/list headers; subtasks still expand under parents.
- [ ] Project Tasks tab, "Due date (latest)" (or clicking the Due Date header again): latest first, **undated still last**.
- [ ] Switching the Tasks tab back to Status / Manual order / Name / Priority restores the Phase › Task list grouping with collapse state intact; drag-and-drop works again in Manual order.
- [ ] In flat mode there are no drag handles; selecting rows and bulk delete works; row menu works.
- [ ] Project Tickets tab, Due date sort both directions: undated tickets last.
- [ ] Subtasks tab (task detail) due-date sort: undated last both ways.
- [ ] `/dashboard/tasks`: clicking "Due date" header → `?sort=due_asc`, page 1, earliest first, undated at the end of the result set (check the last page); click again → `due_desc`; again → no `sort` param, `created_at DESC` order. Search and filters survive each click.
- [ ] `/desk/tickets`: same three-state cycle; tickets with the same due date order by due time; Origin counts unchanged.
- [ ] `?sort=garbage` on either page renders the default order without errors.
- [ ] Header buttons are keyboard-focusable with a visible ring and expose `aria-sort`.
- [ ] `npx tsc --noEmit` passes.

## Verification

```bash
npx tsc --noEmit
npx tsx _docs/task/587-due-sort.check.ts
```

Browser (`pnpm dev`, logged in as pm/admin):
- `/dashboard/tasks` and `/desk/tickets` — header cycle, URL, pagination reset, filters preserved, last page shows undated rows.
- A project with phases + several task lists and mixed dated/undated tasks — Tasks tab both due sorts, flat rendering, return to grouped view, Manual order drag still works.
- Same project's Tickets tab and a task's Subtasks tab — undated last both ways.

## Compatibility Touchpoints

- No migration, no API/MCP changes, no `_docs/mcp-tools.md` update.
- `sortTasks` is shared by the project Tasks tab and the Subtasks tab (`_task-subtasks.tsx`); the nulls-last change is intended for both.
- `_shared/` is also rendered by `/projects/legacy/[projectId]/*` — behaviour change applies there too (intended).
- `?sort=` is a new URL param on `/dashboard/tasks` and `/desk/tickets`; existing links without it keep today's order.

## Implementation Notes

### What Changed
- Due-date sorting puts undated items last in both directions, using a shared `compareDueDate()` that already applies the direction. This covers the project Tasks tab, the Subtasks tab and the project Tickets tab.
- On the project Tasks tab, a due-date sort shows one flat list of root tasks. Phase and Task list sections, drag handles and drop zones are not rendered. Subtasks stay nested and follow the same order. Row selection, bulk delete and the row menu still work, and every other sort keeps the grouped tree.
- Quick Links › Tasks and Desk › Tickets accept `?sort=due_asc` / `?sort=due_desc`. The server orders by `due_date` with nulls last (tickets then order by `due_time` with nulls last), then `created_at DESC`. Clicking the "Due date" header cycles default → soonest → latest → default through `useListFilters().navigate` (one transition, `page` reset to 1, search and filters kept). `clearFilters()` leaves `sort` alone on purpose, since a sort is not a filter.

### Files Changed
- `src/lib/tasks/task-sort.ts`: new `compareDueDate()`, which `sortTasks` uses for `due_date`.
- `src/app/(hub)/projects/_shared/_ticket-list-view.tsx`: uses `compareDueDate()` for the `due_date` sort.
- `src/app/(hub)/projects/_shared/_list-view.tsx`: `flat` mode (`sortKey === "due_date"`): `flatRoots`, sorted children, no handle or drop zone, and the empty state when there are no tasks.
- `src/lib/list-filters/sort.ts` (new): `SORT_PARAM`, `DueSort`, `parseDueSort`, `nextDueSort`.
- `src/components/list-filters/due-sort-header.tsx` (new): `DueSortHeader` button (`type="button"`, focus ring, `aria-label` naming the current order, ▲/▼) and `dueAriaSort()`.
- `src/app/(hub)/dashboard/tasks/page.tsx`, `_all-tasks-index.tsx`: server order from `?sort=`, and the header in the `<th aria-sort>`.
- `src/app/(hub)/desk/tickets/page.tsx`, `_filed-issues-index.tsx`, `_filed-issues-table.tsx`: server order from `?sort=` (with `due_time` as the tie-break), and `dueSort`/`onDueSort` props passed down to the header.
- `_docs/task/587-due-sort.check.ts` (new): pure-logic check.

### Deviations From Plan
- `DueSortHeader` only displays the sort and doesn't read the router itself. It takes `sort` and `onSort`, and each page navigates through its existing `useListFilters().navigate`, so a sort change dims the table like any other URL change. The plan had the header build its own URL with `useRouter`.
- On Desk › Tickets the header row is a div grid with no table or row roles, so `aria-sort` would be invalid ARIA. The current order is given in the button's `aria-label` instead. The Quick Links Tasks page is a real `<table>` and gets `aria-sort` on the `<th>`.
- `_list-view.tsx` did not need a separate `_flat-task-list.tsx` file: the change is about 10 lines and the file stays around 230 lines.

### Verification Run
- `npx tsc --noEmit`: PASS
- `npx tsx _docs/task/587-due-sort.check.ts`: PASS
- `npx eslint` on all changed files: PASS (no findings)
- Browser acceptance: NOT RUN (left for the `test` stage)

## Quality Gate Notes

### Result
PASS

### Standards Review
- No dead code, no `any`, no debug logging. The new helpers are small and pure (`compareDueDate`, `parseDueSort`, `nextDueSort`) and covered by `587-due-sort.check.ts`.
- The nulls-last rule lives in one place (`compareDueDate`), used by both the task and ticket client-side sorts. The server sorts use PostgREST `nullsFirst: false`.
- The flat-mode branch in `_list-view.tsx` adds about 10 lines and leaves the grouped path unchanged. Hooks are still called unconditionally (`DndContext` and `useListDnd` stay mounted).
- Fixed: the header comment in `dashboard/tasks/page.tsx` said the list was always sorted by `created_at DESC`; it now mentions the `?sort=` option.
- Not fixed (nit): in `_list-view.tsx`, `flatRoots` calls `sortTaskList(..., "due_date", ...)` directly rather than through `orderTasks`. That keeps the `useMemo` deps accurate without a stable callback. The behaviour is identical.

### Deviations
- Minor: `DueSortHeader` takes `sort` and `onSort` and doesn't push the URL itself, so a sort change goes through the page's existing `useListFilters().navigate` transition, the same way filters do.
- Minor: Desk › Tickets gives the current order in the button's `aria-label` rather than `aria-sort`, because the header is a div grid with no table or row roles. Quick Links › Tasks has `aria-sort` on its real `<th>`.
- Minor: no separate `_flat-task-list.tsx`, because the change was too small to need one.
- No scope expansion. The legacy `/projects/legacy/*` routes pick up the change through `_shared/`, as the Compatibility Touchpoints section expected.

### Required Fixes
- None
