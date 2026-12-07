# 534: Projects navigation — By customer / By product views, secondary panel with counts + at-risk, sidebar cleanup

**Created:** 2026-12-04
**Priority:** HIGH
**Type:** enhancement
**Recommended Tier:** balanced
**Status:** Testing

---

## Overview

PMs, Marketing and Admins miss work because the Projects area is split by classification. Example: ABC Company has a StackShift I project and a FlowForge project. A PM working from the StackShift I sidebar link never sees the FlowForge project, so its tasks and tickets get left out. Statuses are also not watched closely, and nothing on the listing shows which projects are slipping.

What causes it today:
- The sidebar's Projects group has one link per classification (6) plus Legacy. Task 474 deliberately has no "All" link and no counts.
- Listing cards have no classification chip (task 481), so nothing says the customer has other products.
- Nothing on the listing flags overdue or inactive projects.

This task changes the Projects navigation to **views**, adds a **secondary panel** for picking a classification or a customer, with **counts and an at-risk marker**, and trims the sidebar.

Decisions agreed with the user (2026-12-04):
- The secondary panel shows on the **listing and status-report pages only**, never on project detail pages.
- The panel shows **counts and an at-risk marker**. This deliberately reverses task 474's "no counts" decision.
- Existing `/projects/<slug>` URLs stay the same.

## Requirements

### R1 — Sidebar: the Projects group becomes views
- [ ] The Projects children become: **By customer**, **By product**, **Legacy**. The 6 classification links are removed from the sidebar.
- [ ] "By product" links to the user's last-visited classification (`useLastTab`, default `stackshift-i`). It shows as active on any `/projects/<slug>` listing or status-report page and on any project page under `/projects/<slug>/…`.
- [ ] "By customer" links to the new route `/projects/customers` (see R3).
- [ ] Bare `/projects` keeps redirecting to the last-visited view. `_use-last-tab.ts` learns a `"customers"` value, and the default for a first visit stays StackShift I.

### R2 — The "By product" secondary panel
- [ ] On `/projects/<slug>` (listing) and `/projects/<slug>/status-report`, show a left panel (about `w-56`) between the sidebar and the content.
- [ ] Panel rows: one per classification, in `CLASSIFICATION_TABS` order. Each row has the label, the project count, and an at-risk marker when at-risk > 0. The marker is a red dot **plus** a visible "N at risk" label or `aria-label`, because colour can't be the only signal. The active row is highlighted, and each row links to `classificationTabHref(id)`.
- [ ] A divider, then a **Status report** link for the active classification (`classificationStatusReportHref`). It is active on the status-report route.
- [ ] Optional quick filter **At risk only**: a toggle that adds `?risk=1` to the listing URL and filters the listing to at-risk projects.
- [ ] The panel can collapse to a narrow rail. The collapsed state is kept in localStorage under its own key, following the `hub:sidebar-collapsed` pattern from task 512.
- [ ] **Phones** (below `md`): no side panel. Show a horizontal scrolling chip row above the listing instead (label + count + at-risk marker). Follow the Desk inbox phone patterns from tasks 515–517.
- [ ] **Never** shown on project detail pages (`/projects/<slug>/<projectId>/…`).

### R3 — The "By customer" view
- [ ] New route `/projects/customers`. `customers` is a **new reserved slug**: add a static folder so it wins over `[classification]`, and add it to the reserved-slug list in `_docs/context/projects.md`.
- [ ] Left panel: a searchable alphabetical list of customers that have at least one visible, non-deleted, non-merged, non-archived v2 project. Each row shows the company name, the project count, and the at-risk marker.
- [ ] Main area: the selected customer (`?customer=WRQ-CLIENT-XXXX`) with **all** their projects across every classification. Use the existing list row and card components. Each project shows classification chips (all of them), status, open tasks, overdue tasks, open tickets, and last activity. Each project links to its project page via `projectHref`. Add a link to `/customers/[customerId]`.
- [ ] No customer selected: show the first customer alphabetically on desktop, or the customer list on phones. Empty state: icon + one line + a link to Customers.
- [ ] Phones: the customer list is the page; picking a customer shows the project list with a back control.
- [ ] Visibility matches the classification listing exactly: the same membership gate for gated roles, the same developer allow-list, client → redirect, and test projects only for Test Users.

### R4 — Counts and the at-risk rule (one shared lib)
- [ ] New pure module `src/lib/projects/at-risk.ts`: `isProjectAtRisk(signals, thresholds)` + `DEFAULT_AT_RISK_THRESHOLDS`, plus a `.check.ts` under `_docs/task/534-*.check.ts` run with `npx tsx`.
- [ ] A project is **at risk** if it's active (not on_hold, archived, completed, deleted or merged) and **any** of these is true:
  1. it has ≥1 open **task** with `due_date < today`, using `CLOSED_STATUSES` (`src/lib/list-filters/params.ts:166`) and excluding checklist rows through `excludingChecklist()`;
  2. it has ≥1 open **ticket** older than `ticketAgeDays` (default 3) with no staff reply. The implement stage must confirm the ticket table and its open statuses first. If no reliable "staff replied" signal exists, fall back to "open ticket older than N days" and record that in the doc;
  3. it has **no activity** for `inactiveDays` (default 14). Activity = the newest of: task `updated_at`, task comment, time log, ticket update.
- [ ] Thresholds are constants in the lib for now (no settings UI). Record them in the task doc's retrospective.
- [ ] Server loader `loadProjectNavCounts(userId, role)` returns `{ byClassification: Record<ClassificationTabId, {total, atRisk}>, byCustomer: Record<customer_id, {total, atRisk}> }` and the per-project signals. It:
  - reuses the visibility rules of `loadOnboardingProjectsList` — extract the shared gate into a helper rather than copying it;
  - excludes test projects for everyone except Test Users (`loadTestScope()` + `notInList()`);
  - pages every query with `.range(from, from + 999)`;
  - degrades to counts without at-risk if a signal query fails (for example a missing column), never failing the page.
- [ ] Counts use the same working set as the listing's default view: archived and merged projects excluded, `created_at >= 2026-07-06`, `customer_product_id` not null. A project with several classifications counts once under **each** classification, and once per customer.
- [ ] Use a short server cache (`unstable_cache` or equivalent, about 60s, keyed by user) so moving between panel rows doesn't re-run every count query.

### R5 — Sidebar cleanup
- [ ] Move the 3 admin-only StackShift links (outbox, parity, step-down) out of Desk into a "StackShift tools" section on the **Settings** page (admins only, the same `isAdmin` gate). The routes are unchanged. Desk is left with Inbox / Tickets / Contacts.
- [ ] Remove the duplicate **Tickets** entry from **Quick Links**; Desk › Tickets stays. Quick Links becomes Tasks / Time Logs.
- [ ] Hide the **Announcements** stub entry until the feature exists.
- [ ] Remember each group's expanded/collapsed choice (`expanded[item.label]`) in localStorage so it survives reloads.

## Out of Scope / Must-Not-Change

- **Project detail pages**: no panel. The header and tab strip stay as they are. Follow-up (not this task): a "Related projects for this customer" strip in the project header, and every classification shown in the header.
- **Customer page** (`customers/[customerId]/client.tsx`) Projects section rework (classification/status/counts per project) is a follow-up task.
- No changes to the `/projects/<slug>/<projectId>/…` routing, `_project-shell.ts` redirects, `projectHref`/`classificationTabHref`, or the `projects/v2/[[...rest]]` redirect page, except adding the `customers` reserved slug.
- No changes to `loadOnboardingProjectsList`'s query results. Extracting its visibility gate into a helper is allowed only if the behaviour is unchanged.
- Don't touch Team Performance's `risk_level` / escalation definitions (task 524). This task's at-risk rule is a separate navigation signal. A later task may align them.
- No new permissions catalog keys. Panel visibility follows existing listing access. Sidebar links stay gated as today.
- No database migration.
- Legacy listing (`/projects/legacy`) is unchanged.

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `src/app/(hub)/_components/v2-hub-sidebar.tsx` | Modify | Projects children → By customer / By product / Legacy; active matching for By product; StackShift links out of Desk; drop Quick Links › Tickets; hide Announcements; save group expand state |
| `src/app/(hub)/projects/_classification-tabs.ts` | Modify | `customersViewHref()`; reserved `customers` slug noted; `ProjectsTabId` gains `"customers"` |
| `src/app/(hub)/projects/_use-last-tab.ts` | Modify | Accept `"customers"` |
| `src/app/(hub)/projects/page.tsx` | Modify | Redirect to `/projects/customers` when last tab = customers |
| `src/app/(hub)/projects/_listing-shell.tsx` | Modify | Optional `panel` slot: two-column layout on `md+`, chip row on phones |
| `src/app/(hub)/projects/_nav-panel/_products-panel.tsx` | Create | Classification list + counts + at-risk + Status report link + At-risk-only toggle + collapse |
| `src/app/(hub)/projects/_nav-panel/_customers-panel.tsx` | Create | Searchable customer list + counts + at-risk |
| `src/app/(hub)/projects/_nav-panel/_panel-chips.tsx` | Create | Phone chip-row variant shared by both panels |
| `src/app/(hub)/projects/_nav-panel/_use-panel-collapsed.ts` | Create | localStorage collapse state |
| `src/app/(hub)/projects/_nav-panel/_load-nav-counts.ts` | Create | `loadProjectNavCounts()` (server) |
| `src/app/(hub)/projects/_v2-listing/_visibility.ts` | Create | Shared membership/developer/test gate taken from `_load-list-data.ts` |
| `src/app/(hub)/projects/_v2-listing/_load-list-data.ts` | Modify | Use `_visibility.ts`; support `atRiskOnly` |
| `src/app/(hub)/projects/[classification]/(listing)/page.tsx` | Modify | Load counts, render panel, pass `risk` param |
| `src/app/(hub)/projects/[classification]/status-report/page.tsx` | Modify | Wrap in a shell with the panel |
| `src/app/(hub)/projects/customers/page.tsx` | Create | By-customer view (server) |
| `src/app/(hub)/projects/customers/loading.tsx` | Create | Skeleton |
| `src/app/(hub)/projects/customers/_customer-projects.tsx` | Create | Main area for the selected customer |
| `src/lib/projects/at-risk.ts` | Create | Pure at-risk rule + thresholds |
| `_docs/task/534-at-risk.check.ts` | Create | Pure-logic checks |
| `src/app/(hub)/settings/page.tsx` | Modify | "StackShift tools" admin link section |
| `_docs/context/projects.md` | Modify | Reserved slug `customers`; sidebar is now views; counts reinstated (reverses 474) |

## Code Context

### Sidebar Projects group — `src/app/(hub)/_components/v2-hub-sidebar.tsx:61-74`
```tsx
{
  label: "Projects", icon: <LayoutGrid size={18} />, href: V2_ROUTES.PROJECTS,
  children: [
    ...CLASSIFICATION_TABS.map((tab) => ({ label: tab.classification, href: classificationTabHref(tab.id) })),
    { label: "Legacy", href: V2_ROUTES.PROJECTS_LEGACY },
  ],
},
```
Child active state uses `isChildActive(pathname, c.href)` (a path-prefix match). "By product" has a dynamic href (last tab), so it needs its own matcher: active when the path is under `/projects/` and the first segment is a classification slug. Group expansion: `expanded[item.label] ?? (pathname.startsWith(item.href) || childActive)` around line 338; keep `expanded` in localStorage. Desk's StackShift children are at lines 88–93 (`isAdmin`). Announcements stub at line 116. Quick Links at lines 133–147.

### Listing page — `src/app/(hub)/projects/[classification]/(listing)/page.tsx`
A server page: claims → profile role → `client` redirect → `loadOnboardingProjectsList(userId, role, {..., classification: classificationForTab(tabId)})` → `<ListingShell activeTab={tabId}><V2ProjectsListing …/></ListingShell>`. Load nav counts in the same `Promise.all`.

### Listing shell — `src/app/(hub)/projects/_listing-shell.tsx`
A client component, title-only header, `max-w-350 mx-auto px-8`, fixed-light (`bg-[#F4F6FB]`, no `isDark`). It calls `setLastTab(activeTab)`. Add a `panel?: React.ReactNode` prop.

### Visibility gate — `src/app/(hub)/projects/_v2-listing/_load-list-data.ts:58-85`
- `getSettingsViewer(userId)`; test project ids for Test Users only (`loadTestScope()`).
- Gated roles (`isRoleGatedByMembership`, e.g. marketing): exclude projects that have members when the user isn't one of them (projects with no members are unrestricted).
- Developer: allow-list `getDeveloperAccessibleProjectIds(userId)` ∪ test ids.
- Base query: `created_at >= 2026-07-06`, `status <> deleted`, `customer_product_id not null`, `merged_into_project_id is null`, `status <> archived` by default; classification membership through `customer_products!inner` + `.or(classification.eq / classifications.cs, {referencedTable})`, including `legacyClassificationValues()` (task 504).

### Slugs — `src/app/(hub)/projects/_classification-tabs.ts`
`CLASSIFICATION_TABS`, `classificationTabHref`, `classificationStatusReportHref`, `isClassificationTabId`. Reserved slugs: `legacy`, `v2`, `new`, `import`, `unclassified` — add `customers`.

### Overdue + checklist
```ts
// src/lib/list-filters/params.ts
export const CLOSED_STATUSES = ["closed", "Closed"] as const;
q.lt("due_date", today).not("status", "in", `(${CLOSED_STATUSES.join(",")})`)
// src/lib/tasks/exclude-checklist.ts
excludingChecklist((exclude) => { let q = …; if (exclude) q = q.eq("kind", "task"); return q; })
```

### Test data — `src/lib/test-data.ts`
`loadTestScope()` → `{ projectIds, … }`; `notInList(ids)` for `.not("id","in", …)`.

### Open research for the implement stage
- The ticket table linked to a project (`project_id`), its open-status values, and whether a staff-reply timestamp exists. Check the project Tickets tab loader under `projects/[classification]/[projectId]/(tabs)/tickets` and Desk Tickets.
- Whether `tasks.updated_at` exists and is maintained. Otherwise use time logs + comments + status-change times.

## Implementation Steps

1. Write `src/lib/projects/at-risk.ts` (pure) and `_docs/task/534-at-risk.check.ts`. Run it.
2. Take the visibility gate out of `_load-list-data.ts` and put it in `_v2-listing/_visibility.ts`. Check that the listing results are unchanged.
3. Write `_load-nav-counts.ts`: the visible working set (paged), the classification and customer groupings, the signal queries batched by project id (paged, `excludingChecklist`, test-scope), the at-risk evaluation, and the cache.
4. Add the `atRiskOnly` param to `loadOnboardingProjectsList`, filtering to the at-risk project ids from step 3.
5. Build `_nav-panel/*` (products panel, customers panel, chip row, collapse hook) and add the `panel` slot to `ListingShell`.
6. Connect the panel on the classification listing and status-report pages.
7. Create `/projects/customers` (page, loading, main area), add `customersViewHref()`, add `"customers"` to `_use-last-tab.ts`, and update the `/projects` redirect.
8. Sidebar: Projects children → views with the custom "By product" active matcher; StackShift links → Settings section; drop Quick Links › Tickets; hide Announcements; keep group expand state.
9. Update `_docs/context/projects.md`: reserved slug, sidebar views, counts reinstated (reverses 474), the panel shows only on listing and status-report pages.
10. Run `npx tsc --noEmit`, then the browser acceptance pass.

## Acceptance Criteria

- [ ] Sidebar Projects shows exactly: By customer, By product, Legacy. "By product" is highlighted on any classification listing, status report or project page.
- [ ] On `/projects/stackshift-i`, the panel lists all 6 classifications with counts. A count matches that classification listing's default total ("N StackShift I projects").
- [ ] A project with an open overdue task shows in its classification's at-risk count, and appears when **At risk only** is on. Checklist rows never count.
- [ ] A test project never appears in counts for a non-Test User, and does appear for a Test User.
- [ ] A marketing user who isn't a member of a members-only project doesn't see it counted. A developer's counts cover only their accessible projects.
- [ ] `/projects/customers?customer=<ABC>` shows ABC's StackShift I **and** FlowForge projects together, each with classification chips, status and counts. The links open the right project pages.
- [ ] The panel doesn't appear on any `/projects/<slug>/<projectId>/…` page.
- [ ] Phone width: the panel is replaced by the chip row. In By customer, the list → detail → back flow works.
- [ ] Collapsing the panel survives a reload. Sidebar groups remember being expanded or collapsed.
- [ ] Desk shows Inbox/Tickets/Contacts only. An admin finds the StackShift outbox/parity/step-down links on Settings. A non-admin doesn't see them. The direct URLs still work.
- [ ] Quick Links shows Tasks and Time Logs. Announcements is gone.
- [ ] Old links (`/projects/<slug>`, `/projects/v2?tab=…`, `/projects/discrete-development`) still resolve as before. Bare `/projects` goes to the last-visited view.
- [ ] If a signal query fails (for example a missing column), the panel still renders counts and leaves out the at-risk markers. No page error.

## Verification

```bash
npx tsc --noEmit
npx tsx _docs/task/534-at-risk.check.ts
pnpm build   # uses --webpack
```
Browser acceptance as: an admin, a PM, a marketing user who isn't a member of some projects, a developer, a Test User, and a phone viewport (375px). Pick a real customer with 2+ classifications for the By-customer check. Compare panel counts against each listing's toolbar total.

## Compatibility Touchpoints

- `_docs/context/projects.md`: the reserved slug `customers` and the reversal of task 474's no-counts / no-"All" stance must be recorded there.
- Saved and notification URLs don't change. `projects/v2/[[...rest]]` redirects are untouched.
- No migration. No MCP tools touched (`_docs/mcp-tools.md` unaffected).
- `_use-last-tab.ts` localStorage value `"customers"`: older clients reading it fall back to the default through `isProjectsTabId`, so update that guard.
- Follow-ups to plan separately: the related-projects strip in the project header; every classification in the header; the customer page Projects overview; aligning at-risk with Team Performance `risk_level` (524).

## Implementation Notes

### What Changed
- **Sidebar**: the Projects group is now By customer / By product / Legacy. "By product" links to the last classification used and is active on every `/projects/<classification|unclassified>/…` path. The StackShift outbox/parity/step-down links moved out of Desk into Settings. The duplicate Quick Links › Tickets and the Announcements stub are removed. Manually toggled groups are remembered in localStorage (`hub:sidebar-expanded`).
- **By product panel** on the classification listing and status-report pages: one row per classification with its count and an at-risk badge, a Status report link, and an "At risk only" switch (`?risk=1`). It collapses to a rail (`hub:projects-panel-collapsed`) and becomes a chip row on phones.
- **By customer view** at `/projects/customers?customer=<customer_id>`: a searchable customer panel (count + at-risk, "At risk only" client filter), and a main area listing every project of the customer across classifications with classification chips, status, phase, open/overdue tasks, open/stale tickets, last activity, risk reasons, and a link to the customer profile. On phones the list is the page until a customer is picked, with a back link after.
- **At-risk rule** in `src/lib/projects/at-risk.ts` (pure, checked by `_docs/task/534-at-risk.check.ts`). Signals and counts come from `loadProjectNavCounts()` / `loadProjectSignals()`, using session-client reads, paged by 1000 and with id lists chunked to 150.
- **Shared visibility gate**: moved from `_load-list-data.ts` into `_v2-listing/_visibility.ts` with no behaviour change. The listing loader also gained `classification: null` (any known classification), `customerId` and `onlyProjectIds`.

### Files Changed
- `src/lib/projects/at-risk.ts` — new: rule, thresholds, reason labels
- `_docs/task/534-at-risk.check.ts` — new: pure-logic checks
- `src/app/(hub)/projects/_v2-listing/_visibility.ts` — new: shared visibility gate
- `src/app/(hub)/projects/_v2-listing/_load-list-data.ts` — uses the gate; new params
- `src/app/(hub)/projects/_v2-listing/_onboarding-list.tsx` — `?risk=1` counts as a filter (empty state + Clear filters)
- `src/app/(hub)/projects/_nav-panel/_load-nav-counts.ts` — new: visible set, signals, counts
- `src/app/(hub)/projects/_nav-panel/_panel-parts.tsx` — new: frame, aside, links, chips, badges, toggle
- `src/app/(hub)/projects/_nav-panel/_products-panel.tsx` — new: By product panel + phone chips
- `src/app/(hub)/projects/_nav-panel/_customers-panel.tsx` — new: customer panel + phone list
- `src/app/(hub)/projects/_nav-panel/_use-panel-collapsed.ts` — new: collapse state
- `src/app/(hub)/projects/customers/{page,loading,_customer-projects}.tsx` — new: By customer view
- `src/app/(hub)/projects/[classification]/(listing)/page.tsx` — panel + `?risk=1`
- `src/app/(hub)/projects/[classification]/status-report/page.tsx` — panel
- `src/app/(hub)/projects/_listing-shell.tsx` — optional `panel` slot
- `src/app/(hub)/projects/_classification-tabs.ts` — `"customers"` tab id, `customersViewHref()`, `projectsTabHref()`
- `src/app/(hub)/projects/_use-last-tab.ts` — remembers `lastProductTab` separately
- `src/app/(hub)/projects/page.tsx` — redirect via `projectsTabHref()`
- `src/app/(hub)/_components/v2-hub-sidebar.tsx` — views, cleanup, saved expand state
- `src/app/(hub)/settings/page.tsx` — admin "StackShift tools" section
- `_docs/context/projects.md` — reserved slug `customers`; sidebar views; counts reinstated (reverses 474); at-risk rule

### Deviations From Plan
- **No cross-request cache.** `unstable_cache` can't wrap the cookie-bound session client, and switching to `adminClient` would break the "counts = what the viewer's listing shows" rule. `loadProjectNavCounts` is wrapped in React `cache()` (per-request dedupe) instead. Under "At risk only" the counts load before the listing; otherwise they run in parallel with it.
- **Ticket signal.** `tickets` (project dev tickets: open → … → closed) has no staff-reply timestamp. A ticket is stale when it is open and either past its due date or untouched (`updated_at`) for 3+ days.
- **Rule refinements** (encoded and checked in `at-risk.ts`):
  - on_hold, completed and archived projects are never at risk;
  - the inactivity signal applies only to `in_progress` projects;
  - projects created within the 14-day window are exempt from it;
  - activity is task `updated_at`, task comments (optional: dropped silently if that join fails), time logs, and ticket `updated_at`.
- **File layout.** No `_panel-chips.tsx`: the phone variants live beside their panels (`ProductsChips`, `CustomersPhoneList`) and the shared bits in `_panel-parts.tsx`.
- **By customer cards.** The view uses its own compact project card instead of `ProjectRow`, because it needs classification chips and task/ticket stats. It reuses `ProjectPhaseLine`, `OnboardingStatusPill` and `Chip`, plus the listing's open-permission rule.
- **`_onboarding-list.tsx`** (not in the file list) got a one-line change so `?risk=1` counts as a filter.
- **Desk highlight.** The Desk parent no longer highlights while on a StackShift tools page, since those links left the group.

### Verification Run
- `npx tsx _docs/task/534-at-risk.check.ts` — PASS
- `npx tsc --noEmit` — PASS
- `npx eslint` on all changed files — PASS (only pre-existing warnings in untouched project files)
- `pnpm build` (webpack) — PASS (`/projects/customers` listed as a dynamic route). A later class-only edit (at-risk card outline instead of a thick left border, from the design-hook review) wasn't rebuilt.
- Browser acceptance (roles, phone width, count = listing total) — NOT RUN (left for the test stage)

## Quality Gate Notes

### Result
PASS

### Standards Review
- **Fixed — duplicated filter.** The `customer_products` classification `.or()` string (including task 504's legacy values) was built in both `_load-list-data.ts` and `_load-nav-counts.ts`. It's now one helper, `classificationOrFilter()` in `_v2-listing/_visibility.ts`, so the listing and the counts can't disagree on membership.
- **Fixed — classification reads disagreed.** The counts used the union of the array and the primary column; the By customer view used the array, falling back to the column. Both now use `tabIdsForClassifications()` in `_classification-tabs.ts` (the union, matching the documented membership rule).
- **Fixed — copied open rule.** The rule for who can open a project was copied into `_customer-projects.tsx`. It's now `canOpenListedProject()` / `isListingRoleEditable()` in `_project-card-parts.tsx`, used by both the listing and the By customer view, with the original comments kept.
- **Kept — `console.warn`** in `loadProjectSignals` when a signal query fails. It's an intentional warning when the panel degrades to counts without markers, not debug output. Same pattern as the existing `console.warn` in `_onboarding-list.tsx`.
- **Kept — `as unknown as` cast** on the `task_comments` → `tasks!inner(project_id)` embed. The generated types don't model the embedded filter. The cast is confined to that one query, which is optional: a failure only drops comments from the activity signal.
- **Minor, left as is.** `relativeActivity()` reads `Date.now()` at render. Server and client could differ by a day only right at midnight. It's day-granular text, with no functional effect.
- **Conventions:**
  - no `style={{}}` added;
  - class names are static strings;
  - icon-only buttons have `aria-label`;
  - at-risk is shown as icon + number + text, never colour alone;
  - session client for reads (no `adminClient`);
  - every read paged with `.range()`;
  - task counts go through `excludingChecklist()`;
  - no model IDs, migrations, or MCP tools touched.
- After these fixes: `npx tsc --noEmit` PASS; `npx eslint` on the changed folders PASS.

### Deviations
- **Medium — no cross-request cache.** Counts are recomputed on every listing, status-report and By customer request (React `cache()` dedupes within a request only). The alternative was `adminClient` reads, which would break "count = what this viewer's listing shows". Risk accepted; the test stage should watch page latency for PM/admin, who see every project.
- **Medium — ticket staleness.** A ticket is stale when it is open and overdue, or untouched for 3 days. The plan said "no staff reply", but `tickets` has no reply timestamp. This is visible in what users see and is recorded in the doc.
- **Minor — rule refinements.** Inactivity applies to `in_progress` only, and new projects are exempt. Planned for in spirit (the rule takes the status) and covered by the check script.
- **Minor — file layout.** Phone variants live beside their panels (no `_panel-chips.tsx`). The By customer view uses its own card instead of `ProjectRow`, as R3 needs classification chips and stats.
- **Minor — files outside the list.** `_onboarding-list.tsx` (`?risk=1` counts as a filter; shared open rule) and `_project-card-parts.tsx` (shared open rule) were changed; both are in scope.
- No Major deviations: nothing changed on project detail pages, routing redirects, permissions catalog or database.

### Required Fixes
- None.
