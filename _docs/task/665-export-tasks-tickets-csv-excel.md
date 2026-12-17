# 665: Download tasks and tickets as CSV or Excel, filtered by created-date range

**Created:** 2026-12-17
**Priority:** MEDIUM
**Type:** feature
**Recommended Tier:** balanced
**Status:** Testing

> **Task ID check (2026-12-17):** main was fetched over HTTPS; the highest task ID on main is 664 and the highest migration is 256. This task needs no migration. Check main again before committing (see memory: IDs collide with allen-branch).

---

## Overview

PMs and admins want to download task and ticket data for a date range, the way Time Logs already lets them export a period. This task adds an **Export** button to the two cross-project lists:

- **Quick Links › Tasks** (`/dashboard/tasks`)
- **Desk › Tickets** (`/desk/tickets`)

The button opens a small panel with:

1. A **Created** date range. It uses Time Logs' Day / Week / Month / Range panels and adds an "Any time" choice.
2. A format choice: **CSV** or **Excel (.xlsx)**.
3. A one-line summary of the list filters that will also apply.
4. A **Download** button.

The file contains **every row** that matches the page's current filters (search, status, Due date, Assignee, Project) **and** the chosen created-date range, across all pages, not just the 20/50/100 rows on screen.

### Decisions (2026-12-17, user)

| # | Decision |
|---|----------|
| D1 | The range filters on **created date** (`created_at`). Every row has one, so no row drops out silently. The existing Due-date filter still applies as a list filter. |
| D2 | Formats: **CSV and Excel**. The user picks one in the panel. No PDF. |
| D3 | Placement: an **Export button on both list pages**, honouring the page's current filters. No separate export page. |

### Defaults chosen in planning (change before implementing if wrong)

- **Who can export:** whoever can open the page. Tasks: `admin` / `super_admin` / `pm` (the page's hard-coded gate). Tickets: `deskCan(role, "desk.view_inbox")`. No new permission key. The export API enforces the same gates. If export should be its own setting, add catalog keys `tasks.export` / `desk.export` + a seed migration (task 508 rules).
- **Default range:** "This month".
- **Row cap:** 20,000 rows per export. Above that, the panel asks the user to narrow the range and downloads nothing.

## Requirements

### API (data)

- [ ] R1: `GET /api/v2/exports/tasks` and `GET /api/v2/exports/tickets` return JSON pages of export rows: `{ rows, total, nextOffset: number | null }`, 1,000 rows per page, ordered `created_at desc, id desc` (stable across pages). Query params:
  - the list page's own params, unchanged: `search`, `due`, `assignee`, `project`, and for tickets `status` (parsed exactly as the page parses them, including tickets' "absent status = everything except Closed" default),
  - `created_from` / `created_to`: ISO timestamps. `from` is inclusive and `to` is exclusive. Both are optional ("Any time"). Anything that `Date.parse` rejects → 400,
  - `offset`: a non-negative integer, default 0.
- [ ] R2: The session client (`createClient()`) is the only client. **No `adminClient`.** RLS then gives the export the same rows as the list. That includes test data: test rows are visible to Test Users only, as on the list pages. Auth: `getClaims()` → 401. Role gate as above → 403.
- [ ] R3: Tasks go through `excludingChecklist()`, so checklist rows are never exported. Sort order is fixed (created desc). The page's `sort=` param is ignored, because a stable order is needed to page.
- [ ] R4: Do not copy the filter logic. Move the predicates the pages build inline into shared server helpers, and have **both** the page and the export route call them (see Proposed File Changes). The list pages must behave exactly as before.
- [ ] R5: `total` comes from `{ count: "exact" }` on the first page. If `total > 20000`, return `{ rows: [], total, nextOffset: null, tooMany: true }` without fetching rows.
- [ ] R6: Each page resolves, for its own rows only:
  - assignee names: one `profiles` `select("id, full_name").in("id", ids)` per page. Tickets use `assignees`, fall back to `assignee_id`, then to the legacy `assignee_name` text (same order as `ticketAssigneeIds()`),
  - hours logged: `loadTaskHours()` / `loadTicketHours()` (session client, RPC with fallback),
  - the absolute item URL: `buildProjectHref` + `buildItemHref`, made absolute with the request origin (`new URL(href, req.nextUrl.origin)`).

### Columns

- [ ] R7: **Tasks:** Task ID (`display_id`), Title, Project, Customer ID (`projects.customer_id`), Status (label via `STATUS_LABEL`/`normalizeStatus`), Priority (label), Assignees (names, `; `-separated), Start date, Due date, Estimate (h), Hours logged, Completed on, Created at, Updated at, Link.
- [ ] R8: **Tickets:** Ticket ID (`display_id`), Title, Project, Customer ID, Origin (`Desk email` when `source_inbox_id` is set, otherwise `Manual`), Desk ticket # (`inbox.ticket_id`), Status (label from `STATUS_FILTER_OPTIONS`), Severity, Assignees, Due date (+ time when set), Responded at (`inbox.first_response_at`), Hours logged, Created at, Updated at, Link.
- [ ] R9: Dates use `YYYY-MM-DD`. Timestamps use `YYYY-MM-DD HH:mm` in the **browser's** local time. The client formats them, and the API returns raw ISO. Hours are a number with 2 decimals. Unknown status/priority values fall back to the raw value, never blank.

### Client (UI)

- [ ] R10: A shared `ExportMenu` component (`src/components/list-export/export-menu.tsx`, used by both pages). It has a pill button with `Download` + "Export", in the same style as Time Logs' "Export PDF" pill. It sits on the toolbar right after `ListFilterBar`, before the flex spacer, on both pages.
- [ ] R11: The panel contains:
  - **Created**: preset chips "Any time", "This month", "Last month", "This week", plus Day / Week / Month / Range tabs that reuse `DayPanel`…`RangePanel` from `dashboard/timelogs/_time-period-panels.tsx` (the same reuse as `due-date-filter.tsx`),
  - a **Format** radio: CSV / Excel,
  - an **Includes** line listing the active page filters in words (e.g. "Status: all except Closed · Assignee: 2 people · Search: "login""), or "No other filters",
  - a **Download** button.
- [ ] R12: Download fetches pages in order until `nextOffset` is null. The button shows a spinner and "Fetching 2,000 of 3,412…". Esc or Cancel aborts the run (`AbortController`). Errors show inline in the panel. Zero rows → inline "Nothing to export for these filters", and no file. `tooMany` → inline "3,412 rows is more than the 20,000 limit; narrow the date range."
- [ ] R13: The browser converts the range to bounds: `created_from` = local midnight of the first day, `created_to` = local midnight of the day after the last day (exclusive), both sent with `toISOString()`. This keeps "November" meaning the user's November (Manila), not UTC's.
- [ ] R14: File building happens in the browser:
  - **CSV:** UTF-8 with a BOM (so Excel shows accents correctly), CRLF line endings, RFC 4180 quoting. **Formula-injection guard:** a text cell that starts with `=`, `+`, `-`, `@`, tab or CR gets a leading `'`. Titles come from customer emails.
  - **Excel:** `await import("xlsx")` (dynamic, so it stays out of the page bundle), `aoa_to_sheet`, a bold-free header row, column widths from the header lengths, sheet name "Tasks" / "Tickets", `XLSX.writeFile`. Dates are written as text in the same format as CSV, to keep it simple.
  - **File name:** `webriq-{tasks|tickets}_{from}_to_{to}.{csv|xlsx}`, or `webriq-{tasks|tickets}_all-time_{today}.{ext}`.
- [ ] R15: Accessibility and polish: `aria-haspopup="dialog"` / `aria-expanded` on the button, focus moves into the panel, Esc closes it, focus rings visible, loading state on Download, lucide icons only, Tailwind only (no `style={{}}`), v2 light theme classes the same as the toolbars.

## Out of Scope / Must Not Change

- The list pages' visible behaviour, sorting, pagination and filters (R4 refactor only).
- Time Logs' PDF export.
- No PDF export for tasks or tickets. No scheduled or emailed exports. No new page.
- No `adminClient` and no RLS changes. No migration, no permission catalog keys (unless the "who can export" default is changed before implementing).
- The project-level Tasks/Tickets tabs and the Dev Dashboard (follow-up if wanted).
- Comments, descriptions and attachments are not exported (descriptions are long HTML; possible follow-up column).

## Proposed File Changes

| File | Change |
|------|--------|
| `src/lib/list-filters/task-list-query.ts` (new) | `applyTaskListFilters(query, { search, listFilters, today })`: search `.or(...)` + `applyListFilters`, moved from `dashboard/tasks/page.tsx`. |
| `src/lib/tickets/status-filter.ts` (new) | Move `STATUS_FILTER_OPTIONS`, `ALL_STATUS_VALUES`, `parseStatusFilterParam` here (so `src/lib` never imports a route's private file). `desk/tickets/_status-filter.ts` re-exports them, so its client importers are unchanged. |
| `src/lib/tickets/ticket-list-query.ts` (new) | `applyTicketListFilters(query, { statusSelected, search, listFilters, today })`: the body of `applyTicketFilters` from `desk/tickets/page.tsx`, unchanged (zero-status sentinel, `scalarAssigneeColumn: "assignee_id"`). |
| `src/lib/exports/created-range.ts` (new, pure) | `createdBounds(period \| null) → { from?: string; to?: string }` (R13), `exportFileName(...)`, `parseCreatedParams(searchParams)` → `{ from, to } \| { error }`. |
| `src/lib/exports/csv.ts` (new, pure) | `toCsv(header, rows)` with BOM, quoting, formula guard (R14). Replace `pm-dashboard.tsx`'s private `csvCell` with this **only if** it's a drop-in; otherwise leave it. |
| `src/lib/exports/columns.ts` (new, pure) | Column definitions for tasks and tickets: `{ header, value(row) }[]` + `toMatrix(rows, columns)`. Both CSV and XLSX use them. |
| `src/app/api/v2/exports/tasks/route.ts` (new) | R1–R7. |
| `src/app/api/v2/exports/tickets/route.ts` (new) | R1–R6, R8. |
| `src/components/list-export/export-menu.tsx` (new, client) | R10–R15. Props: `kind: "tasks" \| "tickets"`, `filterSummary: string`. Reads the current list params from `useSearchParams()` and passes them through. |
| `src/app/(hub)/dashboard/tasks/page.tsx` | Use `applyTaskListFilters`. |
| `src/app/(hub)/dashboard/tasks/_all-tasks-index.tsx` | Render `<ExportMenu kind="tasks" …/>` after `ListFilterBar`. |
| `src/app/(hub)/desk/tickets/page.tsx` | Use `applyTicketListFilters` + `src/lib/tickets/status-filter`. |
| `src/app/(hub)/desk/tickets/_filed-issues-index.tsx` | Render `<ExportMenu kind="tickets" …/>` after `ListFilterBar`. |
| `_docs/task/665-export.check.ts` (new) | Pure checks (see Verification). |

## Code Context

**Time Logs export (the precedent):** `dashboard/timelogs/_time-logs-content.tsx` exports in the browser (`exportTimeLogsToPdf(filteredEntries, …)`), with an `exporting` state and the pill:
```tsx
className="inline-flex items-center gap-1.5 px-3 py-[6.5px] rounded-full border border-[#E2E7F2] bg-white text-[11px] font-semibold text-[#3A4565] hover:border-[#A8C6F5] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
{exporting ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
```

**Period panels reuse:** `src/components/list-filters/due-date-filter.tsx` already imports
`DayPanel, WeekPanel, MonthPanel, RangePanel` from `@/app/(hub)/dashboard/timelogs/_time-period-panels` and `periodLabel, stepPeriod` from `_time-logs-shared`. Copy its tab + draft → Cancel/OK pattern. `DuePeriod` in `src/lib/list-filters/params.ts` has the same shape as `PeriodValue`. `dueRange(p)` gives inclusive `YYYY-MM-DD` bounds; R13 builds on it.

**Tasks page query (to extract, R4):** `dashboard/tasks/page.tsx`
```ts
excludingChecklist((exclude) => {
  let query = supabase.from("tasks").select("…", { count: "exact" });
  if (exclude) query = query.eq("kind", "task");
  if (searchQ) { const esc = searchQ.replace(/[%,()]/g, ""); query = query.or(`title.ilike.%${esc}%,display_id.ilike.%${esc}%`); }
  query = applyListFilters(query, listFilters, { today });
  …
})
```
Page gate: `if (role !== "admin" && role !== "super_admin" && role !== "pm") redirect(...)`.

**Tickets page query (to extract, R4):** `desk/tickets/page.tsx` → `applyTicketFilters<Q>(query)`: zero statuses → `eq("id", "00000000-…")`; a partial set → `.in("status", statusSelected)`; search as above; `applyListFilters(q, listFilters, { today, scalarAssigneeColumn: "assignee_id" })`. Gate: `deskCan(role, "desk.view_inbox")`. Select embeds `projects(project_id, external_project_id, name)` and `inbox(id, ticket_id, subject, first_response_at)`. Add `customer_id` to the projects embed for the export.

**Hours:** `loadTaskHours(supabase, ids)` / `loadTicketHours(supabase, ids)` return `{ hours: Record<id, number>, error }`, chunked at 500, with the RPC → direct-read fallback built in.

**Links:** `buildProjectHref({ projectDisplayId, isLegacy })` + `buildItemHref(projectHref, "task" | "ticket", display_id)` from `@/lib/projects/deep-links` (both pages already use these).

**xlsx:** already a dependency (`"xlsx": "https://cdn.sheetjs.com/xlsx-0.20.3/…"`), used in `projects/import/_content.tsx` as `import * as XLSX from "xlsx"`. Here it is loaded dynamically instead.

**Pagination rule (CLAUDE.md):** never trust one `.select()` past 1000 rows. The API pages with `.range(offset, offset + 999)`, and the client loops.

**`created_at` filter:** `.gte("created_at", from)` / `.lt("created_at", to)`, applied after the shared list filters.

## Implementation Steps

1. Add `src/lib/tickets/status-filter.ts` and make `desk/tickets/_status-filter.ts` a re-export. Run `tsc`.
2. Add `task-list-query.ts` / `ticket-list-query.ts` and switch both pages to them. Load both pages with a few filters and confirm the counts are unchanged.
3. Add the pure `src/lib/exports/*` modules and `_docs/task/665-export.check.ts`. Run it.
4. Add the two export routes (auth → gate → parse → count → page → names/hours/links).
5. Build `ExportMenu` and mount it on both toolbars.
6. Run `npx tsc --noEmit`, the check, and the browser acceptance below.

## Acceptance Criteria

- [ ] AC1: On `/dashboard/tasks`, Export → "Last month" → CSV downloads a file whose rows equal the tasks created last month (local time) matching the page's current filters. The row count equals the list's total when the same filters apply and the list shows only that month.
- [ ] AC2: The same works on `/desk/tickets`. With no `status` param, Closed tickets are **not** in the file, and the panel says so. With Status = All, they are.
- [ ] AC3: Excel downloads a valid `.xlsx` that opens with one sheet and the R7/R8 columns, in the same order as the CSV.
- [ ] AC4: A range that spans more than 1,000 rows exports all of them (no silent truncation at 1000).
- [ ] AC5: No checklist rows appear in a tasks export.
- [ ] AC6: A non-Test-User never gets test-project rows. A Test User gets them, same as the list.
- [ ] AC7: A developer calling `/api/v2/exports/tasks` gets 403. A developer without `desk.view_inbox` calling `/api/v2/exports/tickets` gets 403. Signed out → 401.
- [ ] AC8: A title starting with `=` shows as text in Excel when the CSV is opened (formula guard). Accented names show correctly (BOM).
- [ ] AC9: Zero matches → inline message, no file. Over 20,000 → inline "narrow the range" message, no file. Cancel aborts a running export.
- [ ] AC10: The list pages' filtering, sorting and pagination are unchanged (R4).
- [ ] AC11: `xlsx` is not in the initial JS of either page (only loaded on an Excel download).

## Verification

- `npx tsc --noEmit`
- `npx tsx _docs/task/665-export.check.ts`. It covers:
  - `createdBounds` for day/week/month/range/null (exclusive end, local midnight),
  - `parseCreatedParams` rejects junk,
  - `toCsv` quoting (comma, quote, newline), BOM, CRLF, the formula guard for `= + - @ \t \r`,
  - `exportFileName`,
  - column `value()` fallbacks (unknown status → raw value, no assignees → empty).
- Browser acceptance as admin and PM: AC1–AC4, AC8–AC10. Check AC11 in DevTools Network.
- API checks with `fetch` from the browser console: AC7 (as a developer), and the 400 for bad `created_from`.
- AC6: compare a Test User's and a normal user's export of the same range, or check the count against the list for each user.

## Compatibility Touchpoints

- No migration and no env vars. `CLAUDE.md` needs no change, unless the "who can export" default becomes catalog keys (then: catalog entry + seed migration + `_docs/context/permissions.md`).
- `_docs/mcp-tools.md` is untouched (no MCP tool).
- The new routes live under `/api/v2/exports/*`, not under `/api/v2/tasks/[taskId]`, so they can't clash with the dynamic segment.

## Implementation Notes

### What Changed
- Both list pages have an **Export** button after `ListFilterBar`. It opens a panel with:
  - Created presets: Any time / This week / This month (default) / Last month,
  - a "Custom…" option with Time Logs' Day/Week/Month/Range panels,
  - a CSV / Excel choice,
  - an "Includes:" line listing the page filters that also apply,
  - Download, which shows "Fetching N of M…" while it runs, and Stop.
- `/api/v2/exports/{tasks,tickets}` return 1,000-row JSON pages ordered `created_at desc, id desc`.
  - They read rows with the session client only and use the same role gates as the pages.
  - Tasks go through `excludingChecklist()`.
  - The 20,000-row cap is checked from the first page's exact count, before any hours or name lookups.
- The browser builds the file. CSV gets a BOM, CRLF line endings, RFC 4180 quoting and the formula guard. Excel uses a dynamic `import("xlsx")` and `aoa_to_sheet`, with column widths taken from the content (capped at 60).
- The list pages now call the shared predicates. Their behaviour is unchanged.

### Files Changed
- `src/lib/list-filters/list-query.ts` (new): `applyTaskListFilters` / `applyTicketListFilters`, moved from the two pages.
- `src/lib/tickets/status-filter.ts` (new): the ticket status vocabulary + `parseStatusFilterParam`, moved here. `desk/tickets/_status-filter.ts` now re-exports it.
- `src/lib/exports/created-range.ts`, `csv.ts`, `columns.ts` (new, pure): bounds, param parsing, file name, CSV, the row types and the columns.
- `src/lib/exports/server.ts` (new): auth and param parsing shared by both routes, `loadProfileNames`, `absoluteItemLink`.
- `src/app/api/v2/exports/tasks/route.ts`, `src/app/api/v2/exports/tickets/route.ts` (new).
- `src/components/list-export/export-menu.tsx` (new).
- `src/app/(hub)/dashboard/tasks/page.tsx`, `src/app/(hub)/desk/tickets/page.tsx`: use the shared predicates.
- `src/app/(hub)/dashboard/tasks/_all-tasks-index.tsx`, `src/app/(hub)/desk/tickets/_filed-issues-index.tsx`: mount `<ExportMenu>`.
- `_docs/task/665-export.check.ts` (new): 17 pure checks.

### Deviations From Plan
- **Assignee names use `adminClient`** (`loadProfileNames`). The plan said "session client only", but `profiles` RLS lets a user read only their own row, so session reads would return "Unknown" for everyone else. This is the same documented display-lookup exception as `getAssignableMembers()` / `_get-project-detail-data.ts`. It reads only `id, full_name`, and only for ids taken from rows the caller already read through RLS. Task and ticket rows are still session-only.
- The two planned helper files (`task-list-query.ts`, `ticket-list-query.ts`) are one file, `src/lib/list-filters/list-query.ts`, because they share the search predicate.
- `ExportMenu` takes no `filterSummary` prop. It builds the "Includes" line itself from `useSearchParams()`, which is the same source the request uses, so the summary can't drift from what is sent.
- No separate count query: the first page's `{ count: "exact" }` decides `tooMany`. The rows of that one over-limit page are read but not returned.
- Excel cells get no formula guard, because SheetJS writes strings as strings (a formula needs an explicit `f`). The guard applies to CSV only, and titles in Excel stay unaltered.
- The `pm-dashboard.tsx` `csvCell` was left alone. The new one adds a formula guard, so it isn't a drop-in replacement.

### Verification Run
- `npx tsx _docs/task/665-export.check.ts`: PASS (17 checks).
- `npx tsc --noEmit` (with `NODE_OPTIONS=--max-old-space-size=8192`; the default 2 GB heap runs out of memory on this repo): PASS.
- `npx eslint` on the changed files: PASS (0 problems after removing one unused disable directive).
- Browser acceptance AC1–AC11 and the API checks (AC7, 400 on a bad `created_from`): SKIPPED. They're left for the test stage and need a running dev server and logins as admin, PM, developer and a Test User.

## Quality Gate Notes

### Result
PASS

### Standards Review
Two findings were fixed during the gate:
- `export-menu.tsx` was 410 lines, over the repo's 400-line limit (`nextjs-file-length-best-practices.md`). The "Created" section is now `src/components/list-export/created-range-picker.tsx` (178 lines): presets, Custom… with the Time Logs panels, `chipClass`, `defaultCreatedRange`. `export-menu.tsx` is now 268 lines. The picker owns its draft state and tells the parent through `onEditingChange`, so Download stays disabled until OK/Cancel, as before.
- Both export routes repeated the paging tail, the `tooMany` reply and the error reply. They now share `exportPageResponse`, `tooManyResponse` and `exportFailed` in `src/lib/exports/server.ts`.

Everything else had no blocking issues:
- No `any`. Casts are limited to the embedded-select row types, which is the same `as unknown as Row` pattern the list pages use.
- No dead code and no debug logging. `console.error` is used only on failure paths.
- Errors are handled on purpose. API: 400 / 401 / 403 / 500, and a hours-lookup failure returns 500 rather than silently writing zeros. Client: inline error, a "nothing to export" note, a cap message, and an abort is not shown as an error.
- Tailwind only. The only `style` use is the pre-existing status pill in the list index. Icons are lucide, the icon-free buttons have text labels, `aria-*` is set on the trigger, radiogroup and dialog, and focus rings are visible.
- No secrets. `adminClient` is used only for the documented profile-name lookup.
- `tsc` (8 GB heap): PASS. `eslint` on all changed files: 0 problems. `665-export.check.ts`: 17/17.

### Deviations
- **Medium:** assignee names are read with `adminClient`, because `profiles` RLS returns only the caller's own row. This is the documented display-lookup exception. It reads only `id, full_name`, and only for ids from rows the caller already read through RLS. Task and ticket rows stay session-only. Acceptable; it's flagged in Implementation Notes for the user.
- **Minor:** one `list-query.ts` file instead of two planned helper files.
- **Minor:** `ExportMenu` builds the filter summary itself instead of taking a `filterSummary` prop.
- **Minor:** no separate count query.
- **Minor:** no formula guard on Excel cells (SheetJS writes strings as strings).
- **Minor:** the picker is a separate file (from this gate).
- None of these change scope, requirements or architecture.

### Required Fixes
- None.
