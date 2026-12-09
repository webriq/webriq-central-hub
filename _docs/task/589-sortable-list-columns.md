# 589: More sortable columns: Quick Links › Tasks, Desk › Tickets, and Logged hours on the project Tasks tab

**Created:** 2026-12-09
**Priority:** MEDIUM
**Type:** enhancement
**Recommended Tier:** deep
**Status:** Testing

---

## Overview

Follow-up to task 587, which made Due date sortable. The user approved (2026-12-09) adding the recommended columns **and** the optional ones on the two server-paginated cross-project lists, plus **Logged hours** on the project Tasks tab:

| Page | Columns made sortable (new) |
|------|------------------------------|
| Quick Links › Tasks (`/dashboard/tasks`) | Task name, Project, Status, Priority, Created (Due date already, 587) |
| Desk › Tickets (`/desk/tickets`) | Ticket name, Project, Status, Severity, Responded, Created (Due date already, 587) |
| Project Tasks tab | Logged hours (Name/Status/Due/Priority/Manual already) |

Decisions (user, 2026-12-09):
- **No Assignee sort** anywhere.
- Sorting the project Tasks tab by **Logged hours renders one flat list** (same as the due-date sort since 587).
- Not sortable (per the earlier recommendation): Assignees, Logged hours on Desk › Tickets (summed after the page loads, so the server can't sort by it), Origin.

**Why a migration:** `tasks.priority`, `tasks.status`, `tickets.severity` and `tickets.status` are free text. PostgREST can only `ORDER BY` a column, so an A–Z sort would come out as critical, high, low, none, normal. Migration **232** adds stored generated rank columns that the server sorts by. The migration is written, not applied, so the code must degrade gracefully until it is.

## Requirements

### URL contract (both cross-project pages)
- [ ] **R1.** `?sort=<key>_<asc|desc>` replaces 587's due-only param and stays backward compatible: `due_asc`/`due_desc` keep working. Keys:
  - Tasks page: `title`, `project`, `status`, `priority`, `due`, `created`.
  - Tickets page: `title`, `project`, `status`, `severity`, `responded`, `due`, `created`.
  - An unknown key, an unknown direction, or a key not allowed on that page is treated as the default (no error).
- [ ] **R2. Default order is unchanged:** `created_at DESC` when `sort` is absent.
- [ ] **R3. Header click cycle:** the column's *first direction* → the reverse → back to the default (`sort` removed). Every click resets to page 1 and keeps search and filters (same `navigate` transition as 587). First directions:

  | Key | First click | Meaning |
  |-----|-------------|---------|
  | `title`, `project` | asc | A–Z |
  | `status` | asc | pipeline order (Open → … → Closed) |
  | `priority`, `severity` | asc on rank | highest first |
  | `due` | asc | soonest (587) |
  | `responded` | desc | most recently responded first |
  | `created` | special | the default *is* created desc, so the Created header shows ▼ when `sort` is absent; a click gives `created_asc` (oldest first), and the next click returns to the default |

- [ ] **R4. Server ordering:** the primary sort column comes first, with **nulls last in both directions**. Then `created_at DESC` as a tie-break, then `id ASC` so pagination is stable (equal ranks must not repeat or skip rows across pages). Column mapping:

  | Key | Tasks | Tickets |
  |-----|-------|---------|
  | title | `title` | `title` |
  | project | `projects(name)` (to-one embed order) | `projects(name)` |
  | status | `status_rank` | `status_rank` |
  | priority / severity | `priority_rank` | `severity_rank` |
  | responded | — | `inbox(first_response_at)` (to-one embed via `source_inbox_id`) |
  | due | `due_date` | `due_date`, then `due_time` |
  | created | `created_at` | `created_at` |

- [ ] **R5. Graceful degrade:** if the query fails with Postgres `42703` and the message names a `*_rank` column (migration 232 not applied), re-run it with the default order. Log one `console.warn`; the page renders normally. This must not be confused with `excludingChecklist()`'s own `42703`/`kind` retry, which checks the message for `kind`.
- [ ] **R6. Headers:** every sortable header is a `<button type="button">` with a visible focus ring and an `aria-label` that names the column and its current order. It shows ▲/▼ when active, using the same look as 587's `DueSortHeader`. On Quick Links › Tasks (a real `<table>`) the `<th>` gets `aria-sort`. On Desk › Tickets (a div grid) there is no `aria-sort` (587 rule). Columns that aren't sortable keep their plain labels.

### Migration 232 (`supabase/migrations/232_sort_ranks.sql`)
- [ ] **R7.** Add stored generated `smallint` columns (`add column if not exists … generated always as (…) stored`):
  - `tasks.priority_rank`: critical 0, high 1, normal 2, low 3, anything else 4. Mirrors `PRIORITY_ORDER` in `task-sort.ts`.
  - `tasks.status_rank` and `tickets.status_rank`: the pipeline order of `STATUS_ORDER`, covering both the canonical and the legacy/Zoho spellings in `STATUS_NORMALIZE` (`_pm-shared.tsx`). Anything else is 0, matching `normalizeStatus()`, which falls back to `open`.
  - `tickets.severity_rank`: Show stopper 0, Critical 1, Major 2, Minor 3, anything else 4. Mirrors `SEVERITY_ORDER` / `normalizeSeverity()`.
- [ ] **R8.** No indexes, policies or functions; RLS is unaffected. Add a header comment noting that it rewrites `tasks`/`tickets` (ACCESS EXCLUSIVE lock while it runs), so it should be applied off-peak. Add the four columns to the `Row` types in `src/types/database.ts` (and `Insert`/`Update` as `?: never`, the generator's convention for generated columns).

### Project Tasks tab: Logged hours
- [ ] **R9.** New `SortKey` `"hours"`, sorted by the same figure the row shows (`hoursById[task.id] ?? 0`). Two new dropdown options: "Logged hours (most first)" (desc) and "Logged hours (least first)" (asc). The Clock header column becomes a sort button with `aria-label` "Sort by logged hours". When a new key is picked from the header, its first click is **desc** (most hours first); every other key keeps its first click asc.
- [ ] **R10.** A sort by hours renders the **flat list** (587's flat mode: root tasks only, subtasks nested under their parent in the same order, no drag-and-drop). Flat mode becomes `sortKey === "due_date" || sortKey === "hours"`. Ties break by due date (nulls last), then title.
- [ ] **R11.** The order updates live when hours are logged (`onHoursLogged` already updates `hoursById`).

## Out of Scope / Must-Not-Change

- No Assignee sort anywhere. No sort on Desk › Tickets' Logged or Origin columns, or on Quick Links' Assignees column.
- The project Tickets tab, Subtasks tab, Board and Calendar views are unchanged (except the shared `sortTasks` signature, which must stay compatible).
- The default orders don't change.
- Filters, search and pagination size handling are not touched. `excludingChecklist()` stays around the task query.
- No sort is persisted per user; it lives in the URL only.
- Desk › Tickets' Origin counts don't order and stay untouched.
- Don't apply the migration. Don't run git.

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `supabase/migrations/232_sort_ranks.sql` | Create | R7/R8 rank columns. |
| `src/types/database.ts` | Modify | R8: rank columns on `tasks`/`tickets`. |
| `src/lib/list-filters/sort.ts` | Rewrite | R1/R3: `ListSort = { key, dir }`, `parseListSort(raw, allowed)`, `serializeListSort`, `nextListSort(current, key, firstDir)`, created special case. Pure. Drops `DueSort`/`parseDueSort`/`nextDueSort` (587); `due_asc`/`due_desc` still parse. |
| `src/lib/list-filters/apply-sort.ts` | Create | R4/R5: `orderBySpec(query, spec)` applies primary + tie-breaks; `withRankFallback(run)` re-runs with the default order on a `42703` that names `_rank`. Server-only (no React). |
| `src/components/list-filters/due-sort-header.tsx` | Replace → `list-sort-header.tsx` | R6: generic `ListSortHeader({ sortKey, sort, onSort, label, firstDir, className })` + `listAriaSort()`. Delete the old file; both callers move over. |
| `src/app/(hub)/dashboard/tasks/page.tsx` | Modify | R1–R5 for tasks. |
| `src/app/(hub)/dashboard/tasks/_all-tasks-index.tsx` | Modify | R6 headers: Task, Project, Status, Priority, Due date, Created. |
| `src/app/(hub)/desk/tickets/page.tsx` | Modify | R1–R5 for tickets. |
| `src/app/(hub)/desk/tickets/_filed-issues-index.tsx` | Modify | Pass `sort` + `onSort` (generalized from 587's `dueSort`/`onDueSort`). |
| `src/app/(hub)/desk/tickets/_filed-issues-table.tsx` | Modify | R6 headers: Ticket, Project, Status, Severity, Responded, Due date, Created. |
| `src/lib/tasks/task-sort.ts` | Modify | R9/R10: `"hours"` key; optional `hours?: Record<string, number>` arg; tie-breaks. |
| `src/app/(hub)/projects/_shared/_tasks/_task-options.ts` | Modify | R9: two hours options. |
| `src/app/(hub)/projects/_shared/_tasks/_use-task-filters.ts` | Modify | R9: first click desc for `hours`. |
| `src/app/(hub)/projects/_shared/_task-table-parts.tsx` | Modify | R9: Clock column → sort button (main grid only; the `panel` variant is unchanged). |
| `src/app/(hub)/projects/_shared/_list-view.tsx` | Modify | R10/R11: flat mode for `hours`; pass `hoursById` into the sort. |
| `_docs/task/589-sort.check.ts` | Create | Pure-logic check: parse/serialize/cycle, `sortTasks` hours + ties, the rank-fallback predicate. |
| `_docs/task/587-due-sort.check.ts` | Modify | Point it at the new `sort.ts` API (or fold it into 589's check and delete it). |

## Code Context

### Text columns (why ranks)
`025_v2_schema.sql:47`: `priority text not null check (priority in ('low','normal','high','critical')) default 'normal'`. `tickets.severity` is Zoho's vocabulary (migration 051): `"Show stopper" | "Critical" | "Major" | "Minor" | "None"`.

### Status spellings to cover (`src/app/(hub)/projects-old/_pm-shared.tsx:108`)
```ts
const STATUS_NORMALIZE = {
  open, in_progress, ready_for_qa, testing_completed, for_client_approval, ready_to_merge, post_live_qa, closed,
  "Open", "In Progress", "Ready for QA/QC", "Testing Completed", "For Client Approval",
  "Ready to Merge", "Post-live QA/QC", "Post Live QA", "Closed",
};  // unknown → "open"
// STATUS_ORDER: open 0, in_progress 1, ready_for_qa 2, testing_completed 3, for_client_approval 4, ready_to_merge 5, post_live_qa 6, closed 7
```

### Migration sketch
```sql
-- Migration 232: sort ranks for text enums (task 589). Rewrites tasks/tickets (ACCESS EXCLUSIVE) — apply off-peak.
alter table public.tasks add column if not exists priority_rank smallint generated always as (
  case priority when 'critical' then 0 when 'high' then 1 when 'normal' then 2 when 'low' then 3 else 4 end
) stored;
alter table public.tasks add column if not exists status_rank smallint generated always as (
  case status
    when 'open' then 0 when 'Open' then 0
    when 'in_progress' then 1 when 'In Progress' then 1
    when 'ready_for_qa' then 2 when 'Ready for QA/QC' then 2
    when 'testing_completed' then 3 when 'Testing Completed' then 3
    when 'for_client_approval' then 4 when 'For Client Approval' then 4
    when 'ready_to_merge' then 5 when 'Ready to Merge' then 5
    when 'post_live_qa' then 6 when 'Post-live QA/QC' then 6 when 'Post Live QA' then 6
    when 'closed' then 7 when 'Closed' then 7
    else 0 end
) stored;
-- tickets.status_rank: same CASE; tickets.severity_rank: 'Show stopper' 0, 'Critical' 1, 'Major' 2, 'Minor' 3, else 4
```

### Generated-column write safety (checked during planning)
A stored generated column rejects explicit writes. Audit results:
- Zoho import upserts (`api/admin/zoho-import/{tasks,issues}/route.ts`) build their rows from Zoho data, not from DB rows: safe.
- `api/v2/tasks/[taskId]/subtasks/route.ts:184`: `insert({ ...row, depth })`, where `row` is built field by field: safe.
- No SQL `insert into tasks/tickets … select *`, `%rowtype` or `jsonb_populate_record` in migrations or manual scripts.
- Detail pages and `_get-project-detail-data.ts` `select("*")` (read-only, so the extra columns are harmless). **The implementer must re-check any PATCH route that might spread a client-sent task or ticket object into `.update()`**; grep `update({ ...` under `src/app/api/v2/{tasks,tickets,projects}`.

### Current server order: `/dashboard/tasks/page.tsx` (from 587)
```ts
const dueSort = parseDueSort(params.sort);
...
const { data, count, error } = await excludingChecklist((exclude) => {
  let query = supabase.from("tasks").select("…, projects(project_id, external_project_id, name)", { count: "exact" });
  if (exclude) query = query.eq("kind", "task");
  ...
  if (dueSort) query = query.order("due_date", { ascending: dueSort === "due_asc", nullsFirst: false });
  return query.order("created_at", { ascending: false }).range(from, to);
});
```
New shape: `withRankFallback((spec) => excludingChecklist((exclude) => orderBySpec(query, spec).range(from, to)), parsedSort)`. `withRankFallback` calls `run(spec)`, and if `error.code === "42703" && /_rank\b/.test(error.message)` it calls `run(null)`.

### `/desk/tickets/page.tsx` (from 587)
```ts
let issuesQuery = applyTicketFilters(supabase.from("tickets").select("… inbox(id, ticket_id, subject, first_response_at)", { count: "exact" }));
if (dueSort) { issuesQuery = issuesQuery.order("due_date", {…}).order("due_time", {…}); }
issuesQuery = issuesQuery.order("created_at", { ascending: false });
const [issuesRes, inboxCountRes, manualCountRes] = await Promise.all([issuesQuery.range(from, to), …counts]);
```
Only the listing query takes the fallback. The two count queries don't order.

### Ordering by a to-one embed
PostgREST (v11+) orders the **parent** by a to-one embedded column with `order=projects(name).asc.nullslast`. In supabase-js that is `.order("projects(name)", { ascending, nullsFirst: false })` with **no** `referencedTable` (that option orders the embedded rows, not the parent). The typed client (`createServerClient<Database>`) may reject the string as a column name. If `tsc` complains, isolate one narrow cast inside `orderBySpec` rather than scattering `as never`. Verify in the browser that the order really changes.

### 587 header and client wiring (to generalize)
- `src/components/list-filters/due-sort-header.tsx`: `DueSortHeader({ sort, onSort, label, className })`, `dueAriaSort(sort)`, ▲/▼ span, `aria-label` "Sort by due date (soonest first | latest first | not sorted)", focus ring `focus-visible:ring-2 focus-visible:ring-[#007BFF]/40`.
- `_all-tasks-index.tsx`: `const dueSort = parseDueSort(searchParams.get(SORT_PARAM));` and `<th className={TH_CLASS} aria-sort={…}><DueSortHeader … onSort={(next) => navigate({ [SORT_PARAM]: next, page: 1 })} className="font-semibold text-[#5F6A88] text-[11px] uppercase tracking-wide" /></th>`. Headers: Task, Project, Status, Priority, Assignees, Due date, Created.
- `_filed-issues-index.tsx` passes `dueSort`/`onDueSort` to `FiledIssuesTable`. Header spans use `text-[9.5px] font-bold uppercase tracking-[0.09em] text-[#5F6A88]`. Columns: Ticket, Origin, Project, Assignees, Status, Severity, Responded, Due date, Created, Logged.

### Project Tasks tab
- `task-sort.ts`: `sortTasks(list, key, dir, normalize)`. `due_date` returns `compareDueDate(...)` (already signed); other keys use `cmp * sign`. `SortableTask` has no `id`. Add `id: string` (every caller's `Task` has it; `_task-subtasks.tsx` also passes tasks) plus an optional 5th arg `hours`.
- `_list-view.tsx` (587): `const flat = p.sortKey === "due_date";` and `flatRoots = sortTaskList(roots, "due_date", p.sortDir, normalizeStatus)`. Generalize to `p.sortKey` and pass `p.hoursById`. `buildPhases(..., (list) => sortTaskList(list, p.sortKey, p.sortDir, normalizeStatus))` should get the hours too, harmless when not flat.
- `_task-table-parts.tsx`: `{!panel && <span className={HEADER_LABEL}><Clock size={11} /></span>}`. `SortHeader` takes `label: string`; widen it to `ReactNode` and add an optional `ariaLabel`.
- `_use-task-filters.ts:72`: `toggleSort(key)` uses asc for a new key; `hours` should be desc.
- `_task-options.ts` `SORT_OPTIONS`: append `{ value: "hours_most", label: "Logged hours (most first)", key: "hours", dir: "desc" }` and `{ value: "hours_least", label: "Logged hours (least first)", key: "hours", dir: "asc" }`.

## Implementation Steps

1. Write `232_sort_ranks.sql` and add the rank columns to `src/types/database.ts`.
2. Re-audit the generated-column write safety (PATCH routes spreading bodies). Record the result in the Implementation Notes.
3. Rewrite `src/lib/list-filters/sort.ts` (pure) and create `apply-sort.ts` (`orderBySpec`, `withRankFallback`).
4. Create `list-sort-header.tsx`, delete `due-sort-header.tsx`, and update both callers.
5. `/dashboard/tasks`: page query + headers.
6. `/desk/tickets`: page query + `_filed-issues-index` props + `_filed-issues-table` headers.
7. Project Tasks tab: `task-sort.ts` hours + ties, options, toggle default, header button, flat mode.
8. Write `_docs/task/589-sort.check.ts`; update or retire 587's check.
9. Run `npx tsc --noEmit`, the checks and ESLint on the changed files, then a browser pass (before and after the migration if possible: before = degrade path).

## Acceptance Criteria

- [ ] Quick Links › Tasks: each of Task, Project, Status, Priority, Due date and Created sorts as specified, including the R3 cycle. The URL shows `?sort=<key>_<dir>`, page resets to 1, and filters and search are kept.
- [ ] Priority "highest first" = Critical, High, Normal, Low, then None/other. Status = pipeline order, with legacy Zoho spellings ranked like their canonical status.
- [ ] Desk › Tickets: each of Ticket, Project, Status, Severity, Responded, Due date and Created sorts. Severity "highest first" = Show stopper → None. Manual tickets (no inbox, so no Responded value) sort last in both directions.
- [ ] Moving through several pages of a rank sort shows no duplicated or missing rows (stable tie-break).
- [ ] The Created header shows ▼ with no param, and a click gives oldest first.
- [ ] `?sort=due_asc` links from 587 still work. `?sort=bogus`, `?sort=severity_asc` on the Tasks page, and `?sort=title_sideways` all render the default order.
- [ ] **Before migration 232 is applied:** status, priority and severity sorts render the default order without an error state, with one warning in the server log. Title, project, due, created and responded sorts work.
- [ ] Project Tasks tab: "Logged hours (most first)" gives a flat list, the highest hours first, and logging time re-sorts the list. Clicking the Clock header starts at most-first. Switching back to Status restores the grouped tree.
- [ ] Creating a task, subtask or ticket, editing status, priority or severity inline, and a Zoho re-import still work after the migration (generated columns are never written).
- [ ] `npx tsc --noEmit` passes, the checks pass, and ESLint is clean.

## Verification

```bash
npx tsc --noEmit
npx tsx _docs/task/589-sort.check.ts
npx eslint <changed files>
```

Browser (`pnpm dev`, pm/admin): every header on both cross-project pages × both directions + pagination; the project Tasks tab hours sort; the degrade path (before 232) and the full path (after 232). SQL after applying 232: `select priority, priority_rank, count(*) from tasks group by 1,2;` and the same for `status`/`severity` on both tables, to confirm no real value falls into the "else" bucket by accident.

## Compatibility Touchpoints

- **Migration 232** (written, not applied). It rewrites `tasks` and `tickets` under an ACCESS EXCLUSIVE lock, so apply it off-peak. Until it's applied, the rank sorts quietly fall back to the default order.
- `src/types/database.ts` is updated by hand. Regenerating the types later should produce the same columns.
- `?sort=` widens from 587's due-only values. Old `due_*` links keep working.
- `sortTasks()` gains an optional arg and `SortableTask.id`. Callers: `_list-view.tsx`, `_task-subtasks.tsx`. The legacy `projects-old` and `/projects/legacy` screens render through `_shared/` or have their own sort; check `tsc`.
- No API, MCP or permission-catalog changes.

## Implementation Notes

### What Changed
- **Migration 232** (`232_sort_ranks.sql`, written, not applied): stored generated `tasks.priority_rank`, `tasks.status_rank`, `tickets.status_rank` and `tickets.severity_rank`, with a verbatim rollback in the header. The four columns are added to `src/types/database.ts` (optional on `Row`, `?: never` on `Insert`/`Update`).
- **`?sort=<key>_<dir>`** (`src/lib/list-filters/sort.ts`, rewritten): `parseListSort` (keys allowed per page, `created_desc` treated as the default), `serializeListSort`, `nextListSort` (first direction → reverse → default; Created is the special case), `effectiveSort`, `FIRST_DIR`, `TASK_SORT_KEYS`/`TICKET_SORT_KEYS`. 587's `due_asc`/`due_desc` links parse unchanged.
- **Server ordering** (`src/lib/list-filters/apply-sort.ts`, new): `orderBySpec(query, sort, columns)` applies the primary column(s) with nulls last, then `created_at`, then `id ASC`. `withRankFallback(sort, run)` re-runs with the default order on a `42703` whose message names `*_rank`, with one `console.warn`. It sits outside `excludingChecklist()`, whose own retry checks for `kind`. The structural `Orderable` type works with the typed `createServerClient<Database>` builder, so no casts were needed, including for the `projects(name)` and `inbox(first_response_at)` embed columns.
- **Headers** (`list-sort-header.tsx` replaces 587's `due-sort-header.tsx`, which is deleted): `ListSortHeader({ sortKey, sort, onSort, label, className })` + `listAriaSort(sort, key)`. The `aria-label` gives the current order in words ("Sort by priority (highest first)").
  - Quick Links › Tasks: Task, Project, Status, Priority, Due date and Created sort; Assignees stays plain. `aria-sort` is on each `<th>`.
  - Desk › Tickets: Ticket, Project, Status, Severity, Responded, Due date and Created sort; Origin, Assignees and Logged stay plain. No `aria-sort`, because the header is a div grid.
  - The Created header shows ▼ when no `?sort=` is set.
- **Project Tasks tab:**
  - New `SortKey` `"hours"` in `sortTasks()`, with an optional 5th arg `hours` (task id → hours; a missing id counts as 0). Ties break by due date (soonest, undated last), then title. `SortableTask.id` is optional, so existing callers compile unchanged.
  - Two dropdown options, "Logged hours (most first/least first)". The Clock header is now a `SortHeader` button with `aria-label` "Sort by logged hours", and `SortHeader` gained `type="button"`, a `ReactNode` label and `ariaLabel`.
  - The first header click on `hours` is desc.
  - Flat mode is `due_date || hours`; it sorts with `p.hoursById`, so the list re-sorts live as time is logged.
- **Write-safety re-audit** (step 2): the PATCH routes `api/v2/tasks/[taskId]` and `api/v2/tickets/[ticketId]` build `patch` field by field (`TaskUpdate`/`TicketUpdate`), with no body spread. The other `.update(patch)` hits are time logs and projects, which aren't affected. Together with the planning audit (Zoho upserts, subtask insert, no SQL `select *` inserts), nothing writes the generated columns.

### Files Changed
- `supabase/migrations/232_sort_ranks.sql` (new): rank columns.
- `src/types/database.ts`: rank columns on `tasks`/`tickets`.
- `src/lib/list-filters/sort.ts` (rewritten), `src/lib/list-filters/apply-sort.ts` (new).
- `src/components/list-filters/list-sort-header.tsx` (new); `src/components/list-filters/due-sort-header.tsx` (deleted).
- `src/app/(hub)/dashboard/tasks/page.tsx`, `_all-tasks-index.tsx`: `TASK_SORT_COLUMNS`, fallback-wrapped query, `sortTh()` headers.
- `src/app/(hub)/desk/tickets/page.tsx`, `_filed-issues-index.tsx`, `_filed-issues-table.tsx`: `TICKET_SORT_COLUMNS`, `listIssues(sort)` + fallback (the Origin counts don't order and aren't wrapped), `sort`/`onSort` props, header buttons.
- `src/lib/tasks/task-sort.ts`: the `"hours"` key + tie-breaks.
- `src/app/(hub)/projects/_shared/_tasks/_task-options.ts`, `_use-task-filters.ts`, `_task-table-parts.tsx`, `_list-view.tsx`: hours options, desc first click, Clock sort button, flat mode for hours.
- `_docs/task/589-sort.check.ts` (new); `_docs/task/587-due-sort.check.ts` (moved to the new API); `_docs/task/470-sort-tasks.check.ts` (see Deviations).

### Deviations From Plan
- `SortableTask.id` is **optional**, not required. Making it required broke `_docs/task/470-sort-tasks.check.ts`, whose fixtures have no ids. Only the hours sort reads the id.
- `_docs/task/470-sort-tasks.check.ts` line 13 asserted the *pre-587* behaviour (undated first on a due-date desc sort), so it had been failing since 587. I updated the expected value to 587's nulls-last order (`"bca"`). This is outside 589's file list but is a one-line fix to a stale check.
- No cast was needed for the embed order columns (the plan expected one might be).

### Verification Run
- `npx tsc --noEmit`: PASS
- `npx tsx _docs/task/589-sort.check.ts`: PASS
- `npx tsx _docs/task/587-due-sort.check.ts`: PASS
- `npx tsx _docs/task/470-sort-tasks.check.ts`: PASS (after the line-13 fix)
- `npx eslint` on all changed source files: PASS (check scripts are lint-ignored by config)
- Browser acceptance (incl. whether PostgREST really orders by `projects(name)` / `inbox(first_response_at)`, and the degrade path before 232): NOT RUN, left for the `test` stage
- Migration 232: NOT APPLIED (by design)

## Quality Gate Notes

### Result
PASS

### Standards Review
- No `any`, no new casts, and no debug logging beyond the one intended `console.warn` on the rank fallback. The URL logic is pure and covered by `589-sort.check.ts` (parse/serialize, the 3-click cycle per key, `orderBySpec` call order, the fallback predicate and retry, the hours sort).
- There's one place per concern. `sort.ts` holds URL semantics and `apply-sort.ts` holds DB ordering. Each page declares only its column map. `ListSortHeader` serves both pages. 587's `DueSortHeader`/`parseDueSort` are gone, with no leftover references.
- The fallback is layered correctly: `withRankFallback` wraps `excludingChecklist`, and the two use separate message tests (`_rank` vs `kind`). On Desk › Tickets only the ordered listing is wrapped, not the Origin counts.
- **Fixed in this gate:** both column maps had a `created: ["created_at"]` entry that `orderBySpec` never read (Created is always the tie-break and only its direction flips). I removed it and documented the reason on `SortColumns`. Re-verified with `tsc` and `589-sort.check.ts`.
- **Accepted (temporary):** while migration 232 isn't applied, a Status, Priority or Severity header still shows ▲/▼ even though the server fell back to the default order. This disappears once 232 is applied. Reporting the fallback back to the UI isn't worth it for a transitional state.
- Nit, left as is: `orderBySpec` still guards `sort.key !== "created"` although no map has a `created` entry any more. It's a cheap safeguard if someone adds one back.

### Deviations
- **Minor:** `SortableTask.id` is optional rather than required, to keep existing callers and fixtures compiling. Only the hours sort reads it.
- **Minor:** a one-line fix to the stale `_docs/task/470-sort-tasks.check.ts` assertion, which had been broken since 587. It's outside the file list, but it's a test fix, not new scope.
- **Minor:** no cast was needed for the embed order columns.
- No scope expansion. There's no Assignee sort, and the project Tickets tab, Subtasks tab, Board and Calendar are untouched. The migration matches R7/R8 (four generated columns, no index, policy or function, verbatim rollback, off-peak note).

### Required Fixes
- None

## Follow-up: sortable-column indicator (user request, 2026-12-09)

### What Changed
- New shared `src/components/list-filters/sort-indicator.tsx` (`SortIndicator({ active, dir })`) replaces the ▲/▼ glyphs, which only appeared on the active column, so nothing showed which columns could be clicked:
  - **Idle:** lucide `ChevronsUpDown`, 12px, at 40% opacity. It's always visible, so touch users can see a column is sortable, and it rises to 90% on hover or keyboard focus of the header (`group`).
  - **Active:** lucide `ArrowUp`/`ArrowDown` in brand blue (`#007BFF`, stroke 2.5), and the label darkens to `#0B1533`.
  - The icon box is a fixed 12px, so labels don't shift between states. The icon is `aria-hidden`; the button label and `aria-sort` carry the meaning.
- Used by all three header components:
  - `ListSortHeader`: Quick Links › Tasks and Desk › Tickets.
  - `SortHeader` in `_task-table-parts.tsx`: the project Tasks tab and the Subtasks tab.
  - `SortHeader` in `_ticket-list-view.tsx`: the project Tickets tab.
- The two project-tab `SortHeader`s also gained `type="button"`, a visible focus ring and the darker active label, matching `ListSortHeader`.
- Columns that can't be sorted (Assignees, Origin, Logged on Desk) show no icon, so the difference is visible at a glance.

### Verification Run
- `npx tsc --noEmit`: PASS. `npx eslint` on the changed files: PASS.
- Browser (local dev, Chrome):
  - `/dashboard/tasks?sort=priority_asc`: idle chevrons on Task/Project/Status/Due date/Created, a blue ↑ on Priority, and Assignees plain. Hover brightens the chevron and the label. The rows came out in the default order, which is the expected fallback while migration 232 is unapplied.
  - `/desk/tickets?sort=due_asc`: chevrons on the seven sortable columns, a blue ↑ on Due date, Origin/Assignees/Logged plain, and rows soonest first.
  - Project Tasks tab: idle chevrons plus a blue ↑ on Status (the default). Clicking the clock header gave "Logged hours (most first)" as a flat list (11:45, 7:23, 6:30, …), with tasks without hours last.
  - The dev overlay showed 2 hydration warnings, both from an `fdprocessedid` attribute a browser extension injects (sidebar button, filter button). Neither comes from this change.

## Follow-up: Status sorts A–Z (user decision, 2026-12-09, after migration 232 was applied)

The user retested after applying 232 and expected Status to sort **alphabetically by label**, not in pipeline order (R3/R4 had specified pipeline). Decision (AskUserQuestion): on the project tabs, **add** A–Z / Z–A and keep pipeline order as the default.

### What Changed
- **Quick Links › Tasks / Desk › Tickets:** the `status` key orders by the plain `status` column instead of `status_rank`. The canonical values (`closed`, `for_client_approval`, `in_progress`, `open`, `post_live_qa`, `ready_for_qa`, `ready_to_merge`, `testing_completed`) sort in the same order as their labels, and the DB collation is case-insensitive, so legacy `Closed` groups with `closed`. No new migration. The header `aria-label` now reads "A to Z" / "Z to A".
- **Project Tasks tab, Subtasks tab, project Tickets tab:**
  - New sort key `status_alpha` (`sortTasks` and the ticket list sort compare normalized keys alphabetically) and new dropdown options "Status (A–Z)" / "Status (Z–A)" (`status_az`/`status_za`, `istatus_az`/`istatus_za`).
  - The Status column header now sorts A–Z, and it shows as active for either Status sort.
  - "Status (pipeline order)" stays the default and stays in the dropdown, and Status sorts stay grouped (not flat).
- `tasks.status_rank` / `tickets.status_rank` (migration 232) are now **unused**. They are kept, because the migration is applied and they're harmless; a later cleanup can drop them. `priority_rank` and `severity_rank` are still used.
- `589-sort.check.ts` gained `status_alpha` assertions, including legacy spellings through `normalize` and the pipeline order staying unchanged.

### Files Changed
- `src/app/(hub)/dashboard/tasks/page.tsx`, `src/app/(hub)/desk/tickets/page.tsx`: `status: ["status"]`.
- `src/components/list-filters/list-sort-header.tsx`: status order words. `src/lib/list-filters/sort.ts`: comment.
- `src/lib/tasks/task-sort.ts`: `status_alpha` key.
- `src/app/(hub)/projects/_shared/_tasks/_task-options.ts`, `_task-table-parts.tsx`, `_ticket-list-view.tsx`, `_project-detail.tsx`: options, header and ticket sort.
- `_docs/task/589-sort.check.ts`.

### Verification Run
- `npx tsc --noEmit`: PASS. `npx eslint` on the changed files: PASS. `npx tsx _docs/task/589-sort.check.ts`: PASS.
- Browser: see `_docs/testing/589-sortable-list-columns.md` § Retest after migration 232.

## Follow-up: task status chips (user request, 2026-12-09)

The user asked to fix the status chips on Quick Links › Tasks (all blue, label "Ready For_qa") and to check the other status components.

### What Changed
- **Quick Links › Tasks** (`dashboard/tasks/_all-tasks-index.tsx`): the generic dashboard `StatusChip` is replaced by a page-scoped `TaskStatusPill`. It uses the same label (`STATUS_LABEL`), pipeline colours (`STATUS_STYLE`) and leading dot as the project Tasks tab's pill. Colours pass through CSS variables (`--status-fg/bg/border`, the documented `style` exception). Legacy Zoho spellings are normalized first.
  - The old chip had no colours for the pipeline statuses, so they fell back to blue.
  - It used `replace("_", " ")`, which swaps only the first underscore, so `ready_for_qa` became "Ready For_qa".
- **`dashboard-shared.tsx`:** removed `StatusChip` and `STATUS_COLORS`. Quick Links was the only consumer (checked with a grep; the HR `StatusChip` is a different component in `hr/_components/chips`).
- **Dev Dashboard `StatusPill`** (`dashboard/_dev/_ui.tsx`): normalizes legacy spellings, so "In Progress"/"Closed" get their own colour and label instead of the "open" fallback and raw text.
- **Merge projects › Review** (`_shared/_merge/_step-review.tsx`): "Task status" rows show `STATUS_LABEL` for canonical keys. This is deliberately **not** normalized, because each raw value is its own row and two rows must never read the same. Other values keep a global underscore replace.
- Checked and left as is: the Status Report tasks panel (already normalizes) and the Orders/Orchestration project and execution statuses (their values have at most one underscore, so the labels come out right).

### Verification Run
- `npx tsc --noEmit`: PASS. `npx eslint` on the changed files: PASS.
- Browser, Quick Links › Tasks (Status Z–A): Ready for QA/QC and Post-live QA/QC are amber, Open is grey, In Progress is blue, For Client Approval is amber, and Closed (including the legacy `Closed`) is green under one "Closed" label.

## Quality Gate Notes (re-run, 2026-12-09: after the indicator, Status A–Z, chip follow-ups and the main merge)

### Result
PASS

### Standards Review
- **Sort indicator:** one shared `SortIndicator`, used by all three header components with no duplicated icon logic. It is decorative (`aria-hidden`), the meaning stays in `aria-label`/`aria-sort`, and the icon box is fixed so labels don't shift.
- **Status A–Z:** `status_alpha` is a separate key in both client sorts, so pipeline order (`status`) is untouched and stays the default. The header shows as active for either Status sort and always clicks into A–Z, so no special case was needed in the toggle functions. The server side needed no new migration: it orders by the plain `status` column.
- **Status chips:** `TaskStatusPill` reuses `STATUS_LABEL`/`STATUS_STYLE` (the project tab's single source of truth) and uses CSS variables for colour, per the CLAUDE.md `style` exception. The dead `StatusChip`/`STATUS_COLORS` were removed after a usage grep. The dev `StatusPill` lookup is now total (normalized key, no `??` fallback needed).
- **Fixed in this gate:** the migration 232 header comment still said the listings order Status by `status_rank`. I added a comment-only note that `status_rank` is now unused and kept, with no SQL change (the migration is already applied). The chip follow-up was missing from this doc, so I added it.
- Renumbering 588 → 589 (main merge) is consistent across code comments, docs, the check script and `TASKS.md`. `tsc` and the 589/587/470 checks pass.
- **Pre-existing, not 589:** ESLint `react-hooks/immutability` error in `_shared/_datetime-field-picker.tsx:153` (last changed in task 563; untouched here).

### Deviations
- **Medium (user-approved):** Status sorts A–Z on the cross-project pages instead of R3/R4's pipeline order, and the project tabs gained A–Z/Z–A options with pipeline kept as the default. This was decided by the user after retesting post-232. `status_rank` is now unused.
- **Medium (user-requested scope addition):** the status chip fixes on Quick Links › Tasks, the dev `StatusPill` and the merge review labels, plus removal of the dead `StatusChip`. This goes beyond 589's original file list, but the user asked for it directly in this session.
- **Minor:** the shared sort indicator (user request) touches the project tabs' header components, which were outside the original list.
- No unapproved scope. No Assignee sort.

### Required Fixes
- None
