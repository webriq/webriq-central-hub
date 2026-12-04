# 535: Projects nav panel — full-height layout, pinned header, load-more list with scroll indicator, Recent customers, matching skeletons, faster signals

**Created:** 2026-12-04
**Priority:** HIGH
**Type:** enhancement + migration
**Recommended Tier:** deep
**Status:** Testing

---

## Overview

Follow-up to task 534 (By product / By customer panels), based on user screenshots of the live UI:

1. **Scroll bug.** On By customer with many customers, the panel is taller than the visible page, so the whole page scrolls. The main sidebar's footer also moves out of place (Quick Links cut off).
   - Cause: the hub shell is `h-screen` and `<main>` (below the 64px header) is the scroll container (`v2-hub-shell.tsx:125`). The panel is `sticky top-0 max-h-dvh` *inside* `<main>`, so it can be up to a full viewport tall: 64px too tall. Its list also never scrolls on its own; the page scrolls instead.
2. **Short panel.** On By product the panel ends after its last row instead of reaching the bottom of the screen.
3. The user wants the customer list to **load what fits on screen first and more on scroll**, with an **animated scroll indicator**.
4. The **search and filter should stay pinned at the top** while the list scrolls. The same goes for the By product panel.
5. **Loading skeletons should match the final layout.** Today the listing and customer view reuse a panel-less listing skeleton, so the layout jumps when the page loads.
6. **Fetching should be as fast as possible.** Today every page waits for all the at-risk queries before anything renders.
7. A **Recently accessed** group at the top of the By customer list.

Decisions (user, 2026-12-04):
- The Recent group lists **customers** (up to 5). Each row shows the last project opened as a subtitle.
- Customer selections are recorded in a new **`customer_views` table** (per user, mirroring `project_views` from task 416).
- Add a **`project_risk_signals` RPC** (one round trip, SECURITY INVOKER) with a code fallback until the migration is applied, plus streaming so the panel never blocks the main content.

## Requirements

### R1 — Full-height panel, no page-level scroll (both panels)
- [ ] On md+ the panel fills `<main>`'s height exactly, from under the header to the bottom of the window, whether the content is short or long. Nothing on the page causes a second scrollbar.
- [ ] New structure. `PanelFrame` becomes `md:flex md:h-full`:
  - the **aside** is `h-full` with columns: pinned header (`shrink-0`), list region (`flex-1 min-h-0 overflow-y-auto overscroll-contain`), optional pinned footer;
  - the **right column** is `md:h-full md:overflow-y-auto` and becomes the page's scroll container on md+.
  - Drop `sticky top-0 max-h-dvh` and `self-start` from the aside.
- [ ] `ListingShell` with a panel uses `h-full` instead of `min-h-full`. Without a panel (Legacy) nothing changes.
- [ ] Pages that listen for scroll on `<main>` must listen on the new scroll container on md+, and on `<main>` below md:
  - `_onboarding-list.tsx:133` — the sticky-header shadow;
  - any others found by searching `querySelector("main")` under `projects/`, apart from `_legacy-listing`, which has no panel.
  - Add a small hook `useScrollRoot()` that finds the closest `[data-scroll-root]` ancestor and falls back to `main`; the right column carries `data-scroll-root`.
- [ ] Sticky headers inside the right column (listing toolbar, status-report header) still stick.
- [ ] Phones are unchanged: no aside, and `<main>` scrolls.

### R2 — Pinned panel header (both panels)
- [ ] **By customer:** the title row (title + collapse button), search field and "At risk only" control are pinned; only the customer list scrolls.
- [ ] **By product:** the title row, **Status report** link and **At risk only** switch move into the pinned header; the classification list scrolls below. The switch still only shows on the listing, not the status report.
- [ ] A 1px divider appears under the header only once the list has scrolled.

### R3 — Load more on scroll (By customer; shared component)
- [ ] The full customer list (id, name, total, atRisk, recent fields) is still sent once. **Rendering** is progressive:
  - first render = rows that fit the list region (`ceil(regionHeight / ROW_HEIGHT) + 4`), measured with `ResizeObserver`;
  - an `IntersectionObserver` sentinel near the end adds `PAGE_SIZE = 20` more rows;
  - a search, filter or customer change resets the window and scroll position.
  - Rationale: the data is small (one row per customer), so rendering in pages gives the load-more feel with no extra round trips — the fastest option.
- [ ] Rows have a **fixed height** (`ROW_HEIGHT`, for example `h-9` = 36px; a row with a subtitle in the Recent group is a fixed `h-12`) so the measurement and the skeleton are exact.
- [ ] A shared `PanelList` component (`_nav-panel/_panel-list.tsx`) handles windowing, the sentinel and the indicator. The By product panel uses it too: 6 rows, never windowed, but it gets the indicator on short screens.

### R4 — Animated scroll indicator
- [ ] When the list has more below the visible area (more rows rendered below, or rows not yet rendered), show at the bottom of the list region:
  - a white fade (`bg-linear-to-t from-white`, `pointer-events-none`);
  - a small pill button "**N more**" with a `ChevronDown` that bounces (`motion-safe:animate-bounce`, `motion-reduce:animate-none`).
  - N = customers not yet visible: matching items minus rows above the bottom of the visible area.
  - Clicking it scrolls the list down by about 80% of its height (`behavior: "smooth"`, `"auto"` under reduced motion). `aria-label="Scroll customer list for more"`.
- [ ] A top fade appears once scrolled away from the top. Both fades go away at the ends. No indicator when everything fits.
- [ ] The indicator updates on scroll (passive listener, throttled with `requestAnimationFrame`) and on resize.

### R5 — Recently accessed customers (By customer panel)
- [ ] A "**Recent**" group sits at the top of the scrollable list, followed by an "**All customers**" heading and the full list. A customer may appear in both. Group headings are small and uppercase; they scroll with the list and are **not** pinned.
- [ ] **Recent** = up to 5 visible customers, ordered by the viewer's latest access, where access is the newer of:
  - `max(project_views.last_accessed_at)` over that customer's visible projects (existing, task 416);
  - `customer_views.last_accessed_at` (new, R6).
- [ ] Recent row: company name + subtitle "Last opened: {project name}". Use the most recently viewed project; with no project view, the subtitle is "Viewed in panel". It shows the same count and at-risk badges, and links to `customersViewHref(id)`.
- [ ] The search and "At risk only" filters apply to both groups. An empty group is hidden. With no views at all (or neither table available), there's no Recent group.
- [ ] Phones (`CustomersPhoneList`) show the same two groups.

### R6 — `customer_views` (migration + recorder)
- [ ] Migration `supabase/migrations/<next>_customer_views.sql` (use the next free number at implement time; 196 is free as of 2026-12-04). Status: **written, not applied**, per the 156/157 convention.
  - Table `public.customer_views(user_id uuid → auth.users on delete cascade, customer_id text → customers(customer_id) on delete cascade, last_accessed_at timestamptz default now(), access_count int default 1, primary key (user_id, customer_id))`. `customer_id` is the text `WRQ-CLIENT-XXXX` key, never a UUID.
  - Index `(user_id, last_accessed_at desc)`.
  - RLS: own-row select/insert/update (`user_id = auth.uid()`), copied from `156_project_views.sql`. No cross-user reads.
  - RPC `record_customer_view(p_customer_id text)`, SECURITY INVOKER upsert (+1 to `access_count`), like `record_project_view` (157).
- [ ] Route `POST /api/v2/customers/[customerId]/view`, modelled on `api/v2/projects/[projectId]/view/route.ts`:
  - 401 without a session;
  - 404 when the customer isn't visible to the caller (session client);
  - 204 otherwise, including when recording fails or the migration isn't applied (logged with `console.warn`).
- [ ] Client beacon `RecordCustomerView`, modelled on `_shared/_record-project-view.tsx` (5-minute throttle per session, `keepalive`, errors swallowed). Mounted in the By customer main area **only when the customer came from `?customer=`** (an explicit pick), not the default first-customer fallback.
- [ ] `loadRecentCustomers()` reads `project_views` + `customer_views` with the session client, paged. A `42P01`/`PGRST205` (missing table) on `customer_views` falls back to project views only.

### R7 — Faster signals: RPC + streaming
- [ ] Migration `<next+1>_project_risk_signals.sql` (written, not applied). It needs migration 163 (`tasks.kind`); note that dependency in the header.
  - `public.project_risk_signals(p_project_ids uuid[], p_today date, p_activity_since timestamptz, p_ticket_stale_before timestamptz)` → `table(project_id uuid, open_tasks int, overdue_tasks int, open_tickets int, stale_tickets int, last_activity_at timestamptz)`.
  - `STABLE`, `SECURITY INVOKER` (RLS applies exactly as with today's session-client queries), `set search_path = public`.
  - Definitions must equal the TS path:
    - open task = `status not in ('closed','Closed')` and `kind = 'task'`;
    - overdue = open task with `due_date < p_today`;
    - open ticket = `status not in ('closed','Closed')`;
    - stale ticket = open ticket with `due_date < p_today` or `coalesce(updated_at, created_at) < p_ticket_stale_before`;
    - `last_activity_at` = the greatest of the newest task `updated_at`, task comment `created_at`, time log `created_at` and ticket `updated_at` since `p_activity_since`, else null.
  - `grant execute … to authenticated`.
- [ ] `loadProjectSignals()` calls the RPC once with all ids (the array goes in the POST body, so no URL-length chunking). On `42883`/`PGRST202` (function missing) or `42703` (`kind` missing) it falls back to the existing chunked queries unchanged. The decision (`riskReasons`) stays in `src/lib/projects/at-risk.ts`.
- [ ] **Streaming.** Split `loadProjectNavCounts` into:
  - `loadNavProjects()`: the visible project set and totals per classification and per customer; one paged query, awaited.
  - `loadNavRisk()`: a promise of at-risk counts per classification, per customer, and the at-risk ids.
  - Pages pass the **promise** to the client panels, which read it with React 19 `use()` inside a `<Suspense>` around each badge slot.
  - So totals and the list render immediately and badges stream in. The main listing never waits for risk signals.
  - Exception: `?risk=1` still awaits them, because it filters by the ids.
- [ ] **No layout shift when badges arrive.** Each row's badge slot has a fixed width (for example `w-10`, right-aligned, empty when 0). The fallback is that empty slot.
- [ ] Run the independent reads in parallel (`Promise.all`): visibility, project list, preferences, recent views. Keep the React `cache()` per-request dedupe.
- [ ] By customer main area: the selected customer's project list + its signals (small) are awaited for the main area only. The panel streams separately in its own `<Suspense>`, so a slow panel can't hold up the main area or the reverse.

### R8 — Skeletons that match the real layout
- [ ] New `_nav-panel/_panel-skeleton.tsx`, pixel-matched to `PanelAside`:
  - same width (`w-56`, or the `w-12` rail when collapsed), `h-full`;
  - pinned header with the same heights: title row, search `h-8`, filter row (By customer); title row, Status report and switch rows (By product);
  - rows at `ROW_HEIGHT`, as many as fill the height (render about 30, clipped by `overflow-hidden`).
- [ ] Route fallbacks render the full frame (panel skeleton + matching main skeleton):
  - `projects/[classification]/(listing)/loading.tsx` → products panel skeleton + the existing listing skeleton (`HeaderSkeleton`, `ToolbarSkeleton`, `RowSkeletonList`), inside the same `ListingShell`-like frame and title;
  - `projects/[classification]/status-report/loading.tsx` → products panel skeleton + the existing status-report skeleton;
  - `projects/customers/loading.tsx` → customers panel skeleton + a **new** customer-view skeleton: name line, summary line, "Customer profile" pill, and 2 project cards at the real card height.
  - Phones: the chips-row skeleton (products) and the customer-list skeleton (customers).
- [ ] The collapsed state must render correctly on the server so skeleton and page agree. Move panel-collapse persistence from localStorage (`hub:projects-panel-collapsed`) to a cookie, `hub_projects_panel=collapsed|open`, `path=/`, 1 year. Server pages and loading files read it with `cookies()`; the client writes it on toggle. If `loading.tsx` can't read cookies in this Next version (check `node_modules/next/dist/docs/`), set a `data-projects-panel` attribute from a server layout under `/projects` and switch the skeleton width with a `group-data-` class. Record which approach was used.
- [ ] The badge Suspense fallbacks (R7) are the empty fixed-width slot, so no skeleton flashes on the badges.

## Out of Scope / Must-Not-Change

- The at-risk rule itself (`src/lib/projects/at-risk.ts`). The RPC only moves the counting into one round trip.
- Project detail pages, routing, redirects, slugs, sidebar links (task 534).
- The Legacy listing, which has no panel.
- The main sidebar component. Its footer problem goes away once the page stops overflowing; verify, don't change it.
- No new permission keys. `customer_views` is per-user and never read across users.
- No `adminClient` reads for counts, signals or recent views.

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `src/app/(hub)/projects/_nav-panel/_panel-parts.tsx` | Modify | `PanelFrame` full height + `data-scroll-root`; `PanelAside` pinned header/list/footer; cookie-backed collapse; fixed badge slot |
| `src/app/(hub)/projects/_nav-panel/_panel-list.tsx` | Create | Windowed list + sentinel + animated scroll indicator + fades |
| `src/app/(hub)/projects/_nav-panel/_use-scroll-root.ts` | Create | Closest `[data-scroll-root]` or `main` |
| `src/app/(hub)/projects/_nav-panel/_use-panel-collapsed.ts` | Modify | Cookie persistence; initial value from the server |
| `src/app/(hub)/projects/_nav-panel/_products-panel.tsx` | Modify | Pinned header (Status report + switch), `PanelList`, streamed badges |
| `src/app/(hub)/projects/_nav-panel/_customers-panel.tsx` | Modify | Pinned search/filter, `PanelList`, Recent + All groups, streamed badges |
| `src/app/(hub)/projects/_nav-panel/_panel-skeleton.tsx` | Create | Skeletons matching both panels (+ phone variants) |
| `src/app/(hub)/projects/_nav-panel/_load-nav-counts.ts` | Modify | Split into `loadNavProjects` / `loadNavRisk`; RPC + fallback; `loadRecentCustomers` |
| `src/app/(hub)/projects/_listing-shell.tsx` | Modify | `h-full` frame with panel |
| `src/app/(hub)/projects/_v2-listing/_onboarding-list.tsx` | Modify | Scroll shadow via `useScrollRoot()` |
| `src/app/(hub)/projects/[classification]/(listing)/page.tsx` | Modify | Await projects only; pass risk promise; cookie |
| `src/app/(hub)/projects/[classification]/(listing)/loading.tsx` | Modify | Full-frame skeleton |
| `src/app/(hub)/projects/[classification]/status-report/page.tsx` | Modify | Same streaming + cookie |
| `src/app/(hub)/projects/[classification]/status-report/loading.tsx` | Modify | Panel skeleton beside the report skeleton |
| `src/app/(hub)/projects/customers/page.tsx` | Modify | Suspense split (panel vs main), recent customers, beacon |
| `src/app/(hub)/projects/customers/loading.tsx` | Modify | Panel + customer-view skeleton |
| `src/app/(hub)/projects/customers/_customer-projects.tsx` | Modify | Mount `RecordCustomerView`; export the card height for the skeleton |
| `src/app/(hub)/projects/customers/_record-customer-view.tsx` | Create | Beacon |
| `src/app/api/v2/customers/[customerId]/view/route.ts` | Create | Recorder route |
| `supabase/migrations/<next>_customer_views.sql` | Create | Table + RLS + `record_customer_view` |
| `supabase/migrations/<next+1>_project_risk_signals.sql` | Create | Signals RPC |
| `_docs/context/projects.md` | Modify | Panel layout and scroll root; Recent group; RPC + fallback; migrations written-not-applied |

## Code Context

### Hub shell — `src/app/(hub)/_components/v2-hub-shell.tsx:98-128`
```tsx
<div className="flex h-screen overflow-hidden bg-slate-50">
  <V2HubSidebar … />
  <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
    <V2HubHeader … />                       {/* 64px */}
    <div className="flex flex-1 overflow-hidden min-h-0">
      <main className="flex-1 overflow-y-auto scrollbar-light">{children}</main>
```
`<main>` has a definite height, so `h-full` children can fill it exactly.

### Current panel — `src/app/(hub)/projects/_nav-panel/_panel-parts.tsx`
`PanelAside`: `hidden md:flex sticky top-0 max-h-dvh w-56 shrink-0 flex-col self-start border-r …`, with a header (`px-4 pt-5 pb-2`, title + collapse button) and `flex min-h-0 flex-1 flex-col overflow-y-auto pb-4` for the content. Collapsed: `w-12` rail. `PanelFrame`: `md:flex md:items-start` → aside + `min-w-0 flex-1` column (header, phone chips, children). `PanelLink`: `mx-2 … px-2.5 py-2 text-[13px]` (height ≈ 36px, so `ROW_HEIGHT = 36` once fixed with `h-9`).

### Current loaders — `_nav-panel/_load-nav-counts.ts`
`loadProjectNavCounts = cache(async (userId, role) => …)` does `loadVisibleProjects()` (one paged query + `_visibility.ts`), then `loadProjectSignals()` (per 150 ids: overdue tasks, open tickets, task activity, time-log activity, ticket activity, comments [optional], open tasks [optional]). It returns `{ projects, byClassification, customers, atRiskProjectIds, signalsAvailable }`. `loadProjectSignals` returns `null` on any required-query failure.

### Scroll listeners on `<main>`
```ts
// _v2-listing/_onboarding-list.tsx:132
useEffect(() => { const main = document.querySelector("main"); … main.addEventListener("scroll", onScroll, { passive: true }); … }, []);
```

### View tracking to mirror
- `supabase/migrations/156_project_views.sql`: table, `(user_id, last_accessed_at desc)` index, own-row RLS select/insert/update, `record_project_view` upsert (+157 touch).
- `src/app/api/v2/projects/[projectId]/view/route.ts`: 401/404/204, best-effort.
- `src/app/(hub)/projects/_shared/_record-project-view.tsx`: sessionStorage throttle (5 min), `keepalive` POST, errors swallowed.
- `src/app/(hub)/projects/_shared/_recent-sort.ts`: `loadViewStats()` (paged read; any error → empty map).

### Existing skeleton pieces — `_v2-listing/_list-skeleton.tsx`
`HeaderSkeleton`, `ToolbarSkeleton`, `RowSkeletonList`, `CardSkeletonGrid`. Pulse class `animate-pulse motion-reduce:animate-none bg-[#EDF0F7]`.

## Implementation Steps

1. Layout: `PanelFrame`/`PanelAside`/`ListingShell` full height + `data-scroll-root`; `useScrollRoot()`; move the listing's scroll shadow onto it. Check the By customer screenshot case (many customers) and the By product case (few rows).
2. `PanelList`: fixed row heights, windowing, sentinel, indicator, fades, reduced motion.
3. Pinned headers: customers (search + filter), products (Status report + switch).
4. Cookie-backed collapse, read on the server; pass it to the panels and skeletons.
5. Skeletons: `_panel-skeleton.tsx` + the three route `loading.tsx` files + the customer-view skeleton. Compare against the loaded page at 1280×800 and 1920×1080 (no shift).
6. Loader split + streaming (`use()` + per-slot Suspense, fixed badge slot); keep `?risk=1` awaited.
7. Write the `project_risk_signals` migration and RPC call with fallback. Check that RPC output equals the fallback on a sample.
8. Write the `customer_views` migration, route, beacon and `loadRecentCustomers`; add the Recent group (panel + phone list).
9. Docs: `_docs/context/projects.md`.
10. `npx tsc --noEmit`, `npx tsx _docs/task/534-at-risk.check.ts`, `pnpm build`, then the browser pass.

## Acceptance Criteria

- [ ] By customer with 200+ customers at 1920×1080 and 1280×800: no page-level scrollbar. The panel reaches the bottom of the window, and only the customer list scrolls. The main sidebar footer stays in place.
- [ ] By product with 6 rows: the panel's white background and border run to the bottom of the window.
- [ ] The search field / filter (customers) and Status report / At risk switch (products) stay visible while the list scrolls.
- [ ] First paint renders only about one screen of customer rows. Scrolling near the end adds rows in steps of 20, with no jump. Search resets to the top.
- [ ] The "N more" indicator shows while rows remain, bounces (static under reduced motion), scrolls the list when clicked, and hides at the end. The top fade shows only after scrolling. No indicator when everything fits.
- [ ] Recent group: after opening 2 projects of customer A and picking customer B in the panel (migration applied), Recent shows B then A, with the right subtitles. Without the migration, A still appears (from `project_views`). Search filters Recent too.
- [ ] `customer_views` RLS: user X can't read user Y's rows. The route returns 404 for a customer the caller can't see.
- [ ] Loading skeleton → page: panel width, header heights and the first rows line up (no visible shift), expanded and collapsed. The collapsed state is correct on a hard reload (no flash).
- [ ] At-risk badges stream in without moving the rows. With network throttling, the listing rows appear before the badges.
- [ ] With the RPC applied: one `rpc/project_risk_signals` request replaces the chunked queries, and its counts equal the fallback's for the same projects (spot-check 10 projects incl. a multi-classified one). Without it: the fallback runs and nothing errors.
- [ ] Timing, admin account (all projects), recorded in the test report: time until the listing appears is no worse than before 534; badge completion time with the RPC vs the fallback.
- [ ] Phones: no change in behaviour beyond the Recent group in the customer list. Chips and list skeletons match.

## Verification

```bash
npx tsc --noEmit
npx tsx _docs/task/534-at-risk.check.ts
pnpm build   # --webpack
```
Browser (Chrome DevTools): Performance panel for layout shift; Network with Fast 3G for streaming order; screenshots at 1920×1080, 1280×800, 375×812; reduced-motion emulation; with and without the two migrations applied (staging).

## Compatibility Touchpoints

- Two **written-not-applied** migrations. The code must degrade:
  - `customer_views` missing → Recent from `project_views` only, recorder no-op;
  - RPC missing → chunked fallback.
  - Applying the RPC migration requires 163 (`tasks.kind`) to be applied first.
- Changing the collapse key from localStorage to a cookie: the old `hub:projects-panel-collapsed` value is ignored (default open). It's a cosmetic preference, so no migration is needed.
- The new scroll root (the right column on md+) affects any future component on these pages that listens to `main` scroll. Document `useScrollRoot()` in `_docs/context/projects.md`.
- No MCP tools touched.

## Implementation Notes

### What Changed
- **Full-height frame (R1).** `PanelFrame` is `md:flex md:h-full`. The aside is `h-full`, no longer sticky or `max-h-dvh`. The right column carries `data-scroll-root` and is the md+ scroll container. With a panel, the page wrapper is `min-h-full md:h-full`, so the panel always reaches the window bottom and the page can't overflow `<main>`. `useScrollRoot()` resolves `[data-scroll-root]` when it actually scrolls, else `main`, and re-checks across the md breakpoint. The listing's sticky-header shadow uses it.
- **Pinned header (R2).** `PanelAside` = title row (`h-12`) + `header` slot (`shrink-0`) + list.
  - Customers: search (`h-8`) and the At risk pill (`h-7`).
  - Products: Status report row and the At risk switch (`h-9` each).
  - A top border and fade appear once the list is scrolled.
- **`PanelList` (R3/R4).**
  - Fixed entry heights (`row` 36 / `recent` 48 / `heading` 28, in `_panel-styles.ts`).
  - Renders 24 rows on the server; `ResizeObserver` then fits the region (+4) and an `IntersectionObserver` sentinel loads 20 more each step.
  - "N more {noun}" pill with a `motion-safe:animate-bounce` chevron. Clicking scrolls 80% (smooth, or instant with reduced motion). `N` = rows below the visible bottom edge, rendered or not.
  - Remounted (`key`) on search/filter change.
- **Recent group (R5).** "Recent" (up to 5, subtitle "Last opened: …" / "Viewed in panel") + "All customers" headings inside the scrolling list. Search and At risk filter both groups. The phone list shows the same groups.
- **`customer_views` (R6).** Migration `196_customer_views.sql` (table, index, own-row RLS, `record_customer_view`). `POST /api/v2/customers/[customerId]/view` (401/404/204). `RecordCustomerView` beacon, mounted only when the customer came from `?customer=`. `loadRecentCustomers()` merges `project_views` + `customer_views`; missing tables are ignored.
- **Signals RPC + streaming (R7).** Migration `197_project_risk_signals.sql` (STABLE, SECURITY INVOKER, depends on 163). `loadProjectSignals()` tries the RPC first in one paged call, then falls back to the chunked queries on `42883`/`PGRST202`/`42703`. `loadProjectNavCounts` is split into:
  - `loadNavProjects()` (totals, awaited);
  - `loadNavRisk()` (a promise, passed un-awaited to the client panels).

  Badges render via `RiskSlot` (fixed `w-10` slot, `Suspense` + `use()`), and the At risk controls via `WhenRiskReady` (same-size placeholder while loading). The By customer main area is its own `Suspense` boundary (`CustomerMain` async server component, `CustomerViewSkeleton` fallback). `?risk=1` still awaits the risk promise.
- **Skeletons (R8).** `_panel-skeleton.tsx` uses the same aside, rail and expanded classes, header heights and row height as the real panels. The route `loading.tsx` files for the listing, status report and By customer render the full frame (panel + `ProjectsTitle` + body), plus the phone chips/list skeletons. `ProjectsTitle` is extracted so the shell and skeletons share one title.

### Files Changed
- `supabase/migrations/196_customer_views.sql` — new (written, not applied)
- `supabase/migrations/197_project_risk_signals.sql` — new (written, not applied; after 163)
- `src/app/api/v2/customers/[customerId]/view/route.ts` — new recorder route
- `src/app/(hub)/projects/layout.tsx` — new: cookie → `data-projects-panel` on a `group/projects contents` wrapper
- `src/app/(hub)/projects/_projects-title.tsx` — new: shared title + page classes
- `src/app/(hub)/projects/_listing-shell.tsx` — full-height page with a panel; uses `ProjectsTitle`
- `src/app/(hub)/projects/_nav-panel/_panel-cookie.ts` — new: cookie name/attr + `setPanelCollapsed()`
- `src/app/(hub)/projects/_nav-panel/_panel-styles.ts` — new: entry heights + width classes (plain module, so server skeletons can use them)
- `src/app/(hub)/projects/_nav-panel/_panel-parts.tsx` — frame, pinned aside, CSS rail, `RiskSlot`, `WhenRiskReady`, `PanelHeading`, toggle placeholder
- `src/app/(hub)/projects/_nav-panel/_panel-list.tsx` — new: windowed list + indicator
- `src/app/(hub)/projects/_nav-panel/_use-panel-collapsed.ts` — deleted in the quality gate: its `setPanelCollapsed()` moved into `_panel-cookie.ts`
- `src/app/(hub)/projects/_nav-panel/_use-scroll-root.ts` — new
- `src/app/(hub)/projects/_nav-panel/_panel-skeleton.tsx` — new
- `src/app/(hub)/projects/_nav-panel/_products-panel.tsx` — pinned header, `PanelList`, streamed badges
- `src/app/(hub)/projects/_nav-panel/_customers-panel.tsx` — pinned filters, `PanelList`, Recent group, streamed badges
- `src/app/(hub)/projects/_nav-panel/_load-nav-counts.ts` — RPC path, `loadNavProjects`/`loadNavRisk`/`loadRecentCustomers`
- `src/app/(hub)/projects/_v2-listing/_onboarding-list.tsx` — scroll shadow via `useScrollRoot`
- `src/app/(hub)/projects/[classification]/(listing)/{page,loading}.tsx` — streaming + full-frame skeleton
- `src/app/(hub)/projects/[classification]/status-report/{page,loading}.tsx` — streaming + panel skeleton
- `src/app/(hub)/projects/customers/{page,loading}.tsx` — Suspense split, Recent, skeleton
- `src/app/(hub)/projects/customers/_customer-projects.tsx` — `recordView` prop + beacon
- `src/app/(hub)/projects/customers/_record-customer-view.tsx` — new beacon
- `src/app/(hub)/projects/customers/_customer-view-skeleton.tsx` — new
- `_docs/context/projects.md` — task 535 section

### Deviations From Plan
- **Collapse is CSS-driven, not React state.** The Next 16 docs say `loading.js` is prefetched, and runtime data like `cookies()` can't be relied on there. So, per the plan's documented fallback:
  - a new `projects/layout.tsx` reads the cookie into `data-projects-panel` on a `display: contents` wrapper, so it has no box and can't affect any `/projects` page;
  - the panel and skeleton widths switch with `group-data-[projects-panel=collapsed]/projects:` classes (verified present in the built CSS);
  - the toggle rewrites the cookie and the attribute in place;
  - the rail and expanded content are both rendered, with CSS choosing one.

  No React state means no hydration flash.
- **Phone customer list renders every row**, without `PanelList`: `<main>` scrolls there, and the plan said phone behaviour stays the same apart from the Recent group. The rows are `h-11` for touch.
- **New shared files beyond the list:** `_panel-styles.ts` (constants exported from a `"use client"` module can't be read by server skeletons), `_panel-cookie.ts`, `_projects-title.tsx`, `_customer-view-skeleton.tsx`. All are small and shared.
- **The RPC call is paged** with `.range()`, because PostgREST caps set-returning RPC results at 1000 rows too.

### Verification Run
- `npx tsc --noEmit` — PASS
- `npx eslint` on all changed folders — PASS (no findings)
- `npx tsx _docs/task/534-at-risk.check.ts` — PASS
- `pnpm build` — the first run failed while downloading the Inter Google Font (`module-not-found` in `[next]/internal/font/google`, a temporary network error). The re-run PASSED. `/projects/customers` and `/api/v2/customers/[customerId]/view` are in the route list, and the `group-data-[projects-panel=collapsed]/projects:{w-12,hidden,flex}` rules are in the built CSS.
- Browser acceptance (screen sizes, layout shift, streaming order, reduced motion, with/without migrations 196/197) — NOT RUN (test stage)
- RPC vs fallback count comparison — NOT RUN (needs 197 applied on staging)

## Quality Gate Notes

### Result
PASS

### Standards Review
- **Fixed — misleading name.** `_use-panel-collapsed.ts` no longer held a hook, only the cookie setter. `setPanelCollapsed()` moved into `_panel-cookie.ts` (a plain module next to the cookie constants), the file was deleted, and the stale comment in `projects/layout.tsx` was updated.
- **Fixed — duplicated skeleton helper.** The `Bar`/pulse helper was copied in `_panel-skeleton.tsx` and `customers/_customer-view-skeleton.tsx`; the latter now imports it.
- **Kept — `as any` RPC/table casts.** Three casts (`project_risk_signals`, `customer_views`, `record_customer_view`), each with the project's usual eslint-disable + "not in the generated Database types until `supabase gen types` re-runs" comment. Same pattern as `user_preferences` / `project_task_comment_counts`. They go away when types are regenerated after 196/197 are applied.
- **Kept — `console.warn`.** On RPC failure (other than "not applied yet"), `customer_views` errors (other than a missing table), and recorder failures. These are intentional fallback warnings, matching `_recent-sort.ts` and the project view route. No debug logging.
- **Behaviour checks:**
  - SQL definitions in 197 mirror the TS fallback (open/overdue tasks with `kind='task'`, open/stale tickets, activity sources including checklist rows for activity like the fallback);
  - the RPC call is paged;
  - `loadNavProjects`/`loadNavRisk` are `cache()`-deduped per request;
  - `?risk=1` is the only path that awaits signals;
  - conditional `use(risk)` in `useCustomerFilters` only runs once the filter is on, which can only happen after the promise resolved.
- **Conventions:**
  - no `style={{}}`, and class names are static (collapse variants verified in the built CSS);
  - icon-only buttons have `aria-label`;
  - the indicator respects reduced motion (`motion-safe:animate-bounce`, `behavior: "auto"`);
  - session client only (no `adminClient`), and every read is paged;
  - `customer_id` (text) is the key in `customer_views`;
  - both migrations are written-not-applied with graceful fallbacks;
  - no git commands run.
- After the fixes: `npx tsc --noEmit` PASS; `npx eslint` on the changed folders PASS.

### Deviations
- **Medium — collapse via CSS + a `/projects` layout instead of React state.** This was the plan's documented fallback, made necessary by Next 16's `loading.js` prefetch rule. The new layout is a `display: contents` wrapper with no box, so other `/projects` pages can't change layout. It is still a new layout across every `/projects` route, including project detail pages, so the test stage should spot-check one project page.
- **Minor — phone customer list renders every row** (no windowing). `<main>` scrolls on phones, and the plan kept phone behaviour unchanged apart from the Recent group.
- **Minor — small shared files added** beyond the file list (`_panel-styles.ts`, `_panel-cookie.ts`, `_projects-title.tsx`, `_customer-view-skeleton.tsx`), needed so server skeletons and client panels share exact classes and heights.
- **Minor — RPC paged with `.range()`.** Not in the plan, but required by the project's 1000-row rule.
- No Major deviations: nothing changed in the at-risk rule, routing, sidebar, permissions, project detail UI or the Legacy listing.

### Required Fixes
- None.

## Test Notes
- Report: `_docs/testing/535-projects-nav-panel-layout-scroll-recent-perf.md` — PASS with gaps.
- Fixed during test:
  1. `PanelList` scroller made `relative` — absolutely positioned `sr-only` badge labels were stretching `<main>`'s scroll height.
  2. `customers/_customer-view-skeleton.tsx` heights set to the measured real view (now matches within 0.5px).
- Still to do: phone and 1280×800 viewports; Recent with 196 applied and its RLS; RPC parity with 197 applied.
