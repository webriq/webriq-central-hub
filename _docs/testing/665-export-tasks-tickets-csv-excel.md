# Test report: task 665 (Export tasks and tickets as CSV / Excel by created-date range)

**Date:** 2026-12-17 · **Env:** local dev (`pnpm dev`, localhost:3000), Chrome, browser time zone `Asia/Manila` · **Session:** Danessa helpdesk (super_admin, Test User) · **Data:** the local dev database (8,198 tasks, 1,413 tickets)

**Result: PASS with gaps.**
- Every check that this session could run passed. That covers AC1–AC5, AC8 (in part), AC9 (in part), AC10, AC11, and AC6 for the Test User side.
- Not run, because they need other accounts or data that doesn't exist:
  - AC7 for a developer (needs a developer login),
  - AC6 for a normal non-Test user,
  - the over-20,000 cap in the browser (the largest dataset is 8,198),
  - opening a formula-like title in real Excel (no title starts with `=`, `+`, `-` or `@`).

The user runs those (see the end of this report).

No data was created or changed. Two export files were written to the user's Downloads folder: `webriq-tasks_all-time_2026-12-17.csv` and `webriq-tickets_all-time_2026-12-17.xlsx`.

## Static and pure checks

| Command | Result |
|---------|--------|
| `npx tsx _docs/task/665-export.check.ts` | PASS: 17 checks |
| `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p .` | PASS (exit 0). The default 2 GB heap runs out of memory on this repo. |
| `npx eslint src/lib/exports src/lib/list-filters/list-query.ts src/lib/tickets/status-filter.ts src/components/list-export src/app/api/v2/exports "src/app/(hub)/desk/tickets" "src/app/(hub)/dashboard/tasks"` | PASS: 0 problems |

## Results

How downloads were captured: `URL.createObjectURL` and `HTMLAnchorElement.prototype.click` were wrapped in the page, so each generated Blob and its file name were kept for inspection. The CSV was parsed with an RFC 4180 parser in the page. The `.xlsx` was read back from `Downloads` with the project's own `xlsx` package (a scratchpad script). API checks used `fetch` from the signed-in page.

| AC | Check | Evidence | Result |
|----|-------|----------|--------|
| — | Signed-out access | `GET /api/v2/exports/tasks` and `/tickets` with no session → **401** `{"error":"Unauthorized"}` | PASS |
| AC1 | Tasks: rows equal the list for the same filters, CSV | Panel → Any time → CSV → "Downloaded 8,198 tasks.", file `webriq-tasks_all-time_2026-12-17.csv`. The list header says "8198 tasks across all projects". The parsed CSV has 8,198 rows, all 15 columns in R7 order, 0 duplicate or empty Task IDs, `Created at` descending, a link on every row. 6,596 rows have assignees, 0 show "Unknown". 6,488 rows have hours. | PASS |
| AC1 | Range = local calendar (Manila) | `created_from/to` = local month bounds. December: API total **305**, all 305 rows' `createdAt` fall in Dec 2026 local time, and the all-time file has **305** rows with `Created at` 2026-12. November: API **216**, file **216**. | PASS |
| AC1 | Filters match the list | `search=reply&due=overdue`: the list shows "No tasks match your filters", API total 0, and Download says "Nothing to export for these filters." `search=reply` alone: API 13. The "Includes" line reads `Search: "reply" · Due: Overdue`. | PASS |
| AC2 | Tickets: default hides Closed | `/desk/tickets` shows "1–16 of 16" (4 filed from Inbox + 12 manual), and the export API default gives 16 with 0 closed rows. `status=all` gives 1,413. `status=` (none ticked) gives 0. | PASS |
| AC3 | Excel | Tickets, Status all, Any time, Excel → "Downloaded 1,413 tickets.", `webriq-tickets_all-time_2026-12-17.xlsx` (958 KB). Read back: one sheet named "Tickets", R8 header in order, 1,413 rows, all 15 columns, 1,413 unique IDs, 1,397 Closed + 16 open (matches the list), Origin values "Manual" / "Desk email", hours as numbers, due date with time (`2027-01-08 19:00`), **0 formula cells**. | PASS |
| AC4 | More than 1,000 rows | 8,198 tasks came over 9 pages. Progress showed "Fetching 3,000 of 8,198…". `offset=1000` returns 1,000 rows with `nextOffset` 2000. No truncation. | PASS |
| AC5 | No checklist rows | The export total (8,198) equals the list total, which already excludes checklist rows. All 8,198 rows have a Task ID, and checklist rows have none. | PASS |
| AC6 | Test data | Test User session: test-project rows (e.g. ABC Test Company) appear in the tickets export as they do on the list. **Not run:** a normal user's export. | PARTIAL |
| AC7 | Role gates | **Not run.** Needs a developer login. 401 (signed out) checked above. By code: tasks route gate = admin/super_admin/pm, tickets = `deskCan(role, "desk.view_inbox")`, the same as the pages. | NOT RUN |
| AC8 | Formula guard + encoding | BOM bytes `ef bb bf` present, and "Niña Anjerrie Baraquil" comes through intact. No real title starts with a formula character, so the guard is covered only by the pure checks (`= + - @ \t \r`, quoting). Excel files have 0 formula cells. | PARTIAL |
| AC9 | Empty / Stop / cap | Empty: "Nothing to export for these filters.", no file. Stop mid-run: "Export cancelled.", no file, button back to Download. Cap: **not reachable** with this data. API logic and message are covered by reading the code. | PARTIAL |
| AC10 | List pages unchanged | `?sort=title_asc&page=2` shows "21–40 of 8198" with titles A–Z. Search + Due filters, the tickets status default, and the Inbox/manual counts all behave as before. | PASS |
| AC11 | `xlsx` lazy-loaded | Before the Excel download, no resource matched `xlsx`. After it, the xlsx chunk had been fetched. | PASS |
| R1 | Bad params | `created_from=not-a-date` → 400 `Invalid created_from`. `offset=-5` → 400 `Invalid offset`. | PASS |
| R15 | Panel accessibility | `aria-expanded` true when open. Focus moves into the dialog on open. Close and Esc both close it and return focus to Export. While Custom… is open, Download is disabled; Cancel re-enables it. The Custom month picker applies: "Nov 2026" is shown and the matching "Last month" chip lights up. | PASS |

Screenshots (local only): panel on open `C:\Users\DWITE COBACHA\AppData\Local\Temp\claude-chrome-screenshots-EzykRN\screenshot-1797493999498-0.jpg`, Custom month picker `…\screenshot-1797494212562-1.jpg`.

## Observations (not failures)

- An all-time export of 8,198 tasks took about 30 s on the dev server (about 3–4 s per 1,000-row page). Production should be faster, but large exports take a while. The progress label makes that visible.
- One legacy task status, `backlog`, is outside the label map and is exported as-is (R9 fallback, intended).

## For the user to run

1. **AC7:** as a developer, open the browser console on any Hub page and run `fetch('/api/v2/exports/tasks').then(r => r.status)` → expect **403**. Also run it for `/tickets` if that developer lacks `desk.view_inbox` → expect **403**.
2. **AC6:** as a non-Test-User admin or PM, export Desk › Tickets with Status = all and Any time. No rows from test projects (e.g. "ABC Test Company") should appear, and the count should equal that user's list total.
3. **AC8 (optional):** create a throwaway ticket on the test project titled `=1+1`, export as CSV, open it in Excel. It should show the text `'=1+1`, not 2.
4. **AC9 cap (optional):** needs more than 20,000 matching rows, which this data doesn't have. Covered by code review only.
