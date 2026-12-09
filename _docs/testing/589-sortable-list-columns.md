# Test Report — 589: More sortable columns (Quick Links › Tasks, Desk › Tickets, Logged hours on the project Tasks tab)

**Date:** 2026-12-09
**Task:** `_docs/task/589-sortable-list-columns.md`
**Result:** PASS for everything that can run before migration 232 is applied, including the sortable-column indicator follow-up. **Deferred:** the post-migration checks: the real rank order for Status, Priority and Severity; that create/edit/import still work once the generated columns exist; and the SQL distribution check. Migration 232 was not applied (by design: written, not applied).

## Environment
- Local dev server (`localhost:3000`, Next.js 16 dev, Turbopack) against the project's configured Supabase, with migration 232 **not** applied.
- Chrome (Claude in Chrome, "Browser 1", Windows), signed in as a super_admin.
- Data at test time: 8,085 tasks on Quick Links › Tasks; 15 tickets on Desk › Tickets (default status filter, 7 of 8 statuses).
- Method: the page HTML for each `?sort=` value was fetched in the signed-in tab (`fetch` + `DOMParser`), and the sorted column was read from the server-rendered rows. Click-cycle checks clicked the real header buttons and read `location.search` and the button `aria-label`.

## Static / pure checks
| Command | Result |
|---|---|
| `npx tsc --noEmit` | PASS (exit 0) |
| `npx tsx _docs/task/589-sort.check.ts` | PASS: parse/serialize, the 3-click cycle per key, the Created special case, `orderBySpec` call order (nulls last, `created_at` + `id` tie-breaks), `isMissingRank`/`withRankFallback` (retries only on a `42703` naming `_rank`), `sortTasks` hours + ties |
| `npx tsx _docs/task/587-due-sort.check.ts` | PASS (moved to the 589 API) |
| `npx tsx _docs/task/470-sort-tasks.check.ts` | PASS (line-13 expectation updated to 587's nulls-last) |
| `npx eslint` on the changed source files | PASS (run in implement and in the indicator follow-up) |

## Results (acceptance criteria)

| # | Criterion | Result | Evidence |
|---|---|---|---|
| A1 | Quick Links › Tasks: Task/Project/Due/Created sort as specified | PASS | Title A–Z: `[UI Revamp]…, Blog #36…, Company Sample…, FAQ…, Improve…, Optimize…, ORDER API…, Products…` (case-insensitive DB collation); Z–A: `Zoho Auth…, YouTube…, Youth…, XState…`. **Project A–Z**: `[DEV] Beelwith… ×5, AB Lekdetectie…`; Z–A: `WSC Group ×2, WMI Home Solutions…`, so the to-one embed order `projects(name)` really orders the parent rows. Due soonest: Jan 3, 2025 first; latest: Dec 31, 2027 → Nov 17, 2027 → Aug 31, 2027 …; Created oldest: Jun 21, 2026 first (Zoho-import timestamps). |
| A2 | Priority highest-first / Status pipeline order | DEFERRED | Needs migration 232. Before 232 both render exactly the default page (identical row lists), which is the R5 fallback (see A7). |
| A3 | Desk › Tickets: Ticket/Project/Responded/Due/Created sort | PASS | Project A–Z: `AB Lekdetectie, Adriani, Amsterdam Sailors, Belmont, Belwith, Casa Kalma, …, Seva Dental`; Z–A is the exact reverse. **Responded** (`inbox(first_response_at)` embed): no error. The one responded ticket comes first in both directions and the 14 without a response come last (nulls last). Due soonest: Dec 09 ×7, Dec 11 ×5, Dec 18 …; latest: Dec 18 ×3, Dec 11 …; Created oldest: Oct 27, Nov 04, Nov 10 …. Ticket name A–Z and Z–A both change the order. |
| A4 | Severity highest-first; manual tickets last on Responded | PARTIAL | Responded nulls-last: PASS (A3). Severity: DEFERRED to 232; before 232 it renders the default order. |
| A5 | No duplicate or missing rows across pages | PASS | Tasks, Project A–Z, pages 1–3 at 20/page: 60 unique, 0 duplicates. Rank-sort pagination is DEFERRED to 232. |
| A6 | Created ▼ by default; a click gives oldest first | PASS | Default `aria-sort` on Tasks: `…descending` on Created. Clicks: Created → `created_asc` ("oldest first") → param removed ("newest first"). |
| A7 | 587 links work; invalid values give the default | PASS | `due_asc`/`due_desc` work (A1). `bogus`, `title_sideways`, `created_desc`, and `severity_asc` on Tasks / `priority_asc` on Tickets (a key not allowed on that page) all render the identical default row list. |
| A8 | Before 232: rank sorts render the default order without an error state | PASS | Tasks `status_asc`/`priority_asc` and Tickets `status_asc`/`severity_asc` render the identical default list, with no error banner. The single server `console.warn` was **not inspected**, because the dev server log is in the user's terminal. |
| A9 | Project Tasks tab: hours sort, flat, live re-sort, header starts at most-first | PASS (live re-sort not exercised) | Clicking the clock header set the dropdown to "Logged hours (most first)" and gave a flat list: 11:45, 7:23, 6:30, 3:08, 1:08, then tasks without hours. Live re-sort after logging time was **not** tested, to avoid writing time logs. It follows from `hoursById` being a memo dependency. |
| A10 | Create/edit/import still work after 232 | DEFERRED | The code audit is clean (PATCH routes build updates field by field, Zoho upserts build rows from Zoho data, the subtask insert is explicit, no SQL `select *` inserts). A live check needs 232 applied. |
| A11 | tsc, checks and ESLint | PASS | See Static. |
| R3 | Header click cycle, page reset, search kept | PASS | Priority: `priority_asc` (highest first) → `priority_desc` (lowest first) → none. Task → `title_asc` (A to Z). From `search=Blog&page=3`, clicking Due date gave `sort=due_asc`, `page=1`, `search=Blog`, and all 20 rows still match "Blog". |
| R6 | Header a11y | PASS | Every sortable header is a `<button type="button">`. The `aria-label` names the column and its current order. On Tasks, `<th aria-sort>` is `n n n n x n d` by default (`x` = Assignees, not sortable). Tickets has no `aria-sort` (div grid, by design). |
| Indicator | Sortable cue (follow-up) | PASS | Idle chevrons on every sortable header, a blue arrow on the active one, no icon on Assignees/Origin/Logged, and hover brightens the cue. Checked on all three pages (see the task doc follow-up). |

## Defects found
- None.

## Observations (not defects)
- Title sort follows the database collation: case-insensitive, with `[UI Revamp]` before `Blog`. This is consistent and expected for the locale collation.
- The Next.js dev overlay shows 2 hydration warnings caused by an `fdprocessedid` attribute a browser extension injects on buttons. They are unrelated to 589.

## What's still needed before Approved
1. Apply migration 232 off-peak (owner's call), then re-run on the same pages:
   - Tasks Priority highest-first = Critical, High, Normal, Low, then other; Status = pipeline order, with legacy Zoho spellings ranked with their canonical status.
   - Tickets Severity = Show stopper → None; Status = pipeline order.
   - Pagination through a rank sort (no duplicates).
   - SQL: `select priority, priority_rank, count(*) from tasks group by 1,2;`, and the same for `status`/`status_rank` on tasks and tickets and `severity`/`severity_rank` on tickets, to confirm no real value falls into the `else` bucket by accident.
   - Create a task, a subtask and a ticket; change status/priority/severity inline; run a Zoho re-import. All must still work.
2. Optional: watch the dev server log for the single `[list-sort] … migration 232 not applied?` warning on a rank sort before 232.
3. User approval, then move 589 to Approved.

## Retest after migration 232 (2026-12-09, user applied 232)

**Result:** PASS. The user reported Status "not alphabetically sorted". Root cause: **not a defect**. Status was built to sort in pipeline order (R3/R4) and was working as specified. The user decided Status should sort A–Z (project tabs: A–Z added, pipeline kept as default); this was implemented and retested.

### Rank columns (read-only script, service key from `.env`, every row paginated)
| Table | Value → rank |
|---|---|
| tasks.priority | critical 0 (×3), high 1 (×42), normal 2 (×8040), low 3 (×42). Nothing in the `else` bucket. |
| tasks.status | open 0 (×2842), backlog 0 (×1, `else`, matches `normalizeStatus` → open), in_progress 1 (×344), ready_for_qa 2 (×190), testing_completed 3 (×2), for_client_approval 4 (×15), post_live_qa 6 (×3), closed 7 (×4728), legacy `Closed` 7 (×2) |
| tickets.severity | Show stopper 0 (×4), Critical 1 (×89), Major 2 (×30), Minor 3 (×606), None 4 (×661) |
| tickets.status | open 0 (×5), in_progress 1 (×4), ready_for_qa 2 (×3), for_client_approval 4 (×3), closed 7 (×1375) |

### Before the change (pipeline order, as built)
- Tasks Status ↑: pages 1–29 all `open` (2,843), page 30 `in progress`; ↓ starts with `closed`. Tickets Status ↑: Open ×5 → In Progress ×4 → Ready for QA/QC … So the server rank sort worked as specified.

### After the change (A–Z)
| Check | Result |
|---|---|
| Quick Links › Tasks, Status A–Z (100/page) | p1 `backlog ×1 > closed ×99` · p48 `closed ×29 > Closed ×2 > for client_approval ×14 > in progress ×55` · p49 in progress · p52 open · p80–81 `ready for_qa … > testing completed ×2`. A–Z, with legacy `Closed` grouped next to `closed`. |
| Quick Links › Tasks, Status Z–A | p1 `testing completed ×2 > ready for_qa ×98` · p2 `… > post live_qa ×3 > open ×5` · p34 `in progress ×40 > for client_approval ×14 > Closed ×2 > closed ×44`. Exact reverse. |
| Desk › Tickets, Status A–Z / Z–A | A–Z: For Client Approval → In Progress → Open → … ; Z–A: Ready for QA/QC → Open → In Progress → … . Header label "Sort by status (A to Z)". |
| Project Tasks tab | The dropdown lists Status (pipeline order) [default], Status (reverse order), **Status (A–Z)**, **Status (Z–A)**, …. Choosing A–Z puts Closed before For Client Approval within a list (pipeline order has them reversed). |
| Quick Links › Tasks, Priority highest first (post-232) | p1 `Critical ×3 > High ×42 > Normal ×55`; lowest first p1 `Low ×42 > Normal ×58`; highest first, last page `Normal ×43 > Low ×42`. PASS. |
| Desk › Tickets, Severity (post-232) | The rank values are verified in the DB table above. The live screenshot missed the column, so the visible order is **not captured**. |

### Observation (pre-existing, not 589)
- The Quick Links › Tasks status chip shows labels like `ready for_qa` / `for client_approval`: the chip replaces only the first underscore. This is a display bug outside 589's scope and doesn't affect the sort order.

### Still open before Approved
- Post-232 write checks: create a task, a subtask and a ticket; change status/priority/severity inline; run a Zoho re-import.
- Optional: drop the now-unused `status_rank` columns in a later migration.
- User approval.
