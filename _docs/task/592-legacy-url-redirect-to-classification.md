# 592 — Legacy project URLs redirect to the project's classification

> Renumbered from 590 on 2026-12-09: 590/591 were taken on main (Allen, scorecard).

**Type:** enhancement · **Priority:** NORMAL · **Migration:** none · **Date:** 2026-12-09

## Problem

A legacy project that later gets a classification (e.g. 435E8DCE-PROJ-01, linked to a FlowForge
`customer_products` row on 2026-12-09) is still served at `/projects/legacy/<projectId>/…`. The
legacy pages load a project by `project_id` without checking classification, so old bookmarks and
saved notification links open the old Legacy view instead of the classified one. Nothing breaks,
but users end up in two different views of the same project.

## Decision (agreed 2026-12-09)

Redirect automatically. No interstitial "moved" page and no stored target URL:

- An interstitial adds a click to every old link. The Hub is behind auth, so a real 301 has no
  SEO value anyway.
- The target is derived, not stored: the project's classification slug + the same sub-path.
  A stored URL would go stale the next time the classification changes.
- A one-time toast on arrival tells the user the project moved, so they can update bookmarks.

## Scope

1. **Redirect in `projects/legacy/[projectId]/layout.tsx`** (the `[projectId]`-level layout, so it
   covers every tab and the task / ticket / milestone detail routes):
   - Load the shell with `getProjectShell(projectId)` and `allowedProjectSlugs(tabs)`
     (`[classification]/[projectId]/_project-shell.ts`), the same lookup the
     `/projects/v2/[[...rest]]` resolver uses.
   - If the project has at least one classification: read `x-pathname` (set by `src/proxy.ts`,
     path + query; same pattern as `[classification]/[projectId]/layout.tsx`), drop the
     `/projects/legacy/<projectId>` prefix, and `redirect(projectHref(slug, projectId, sub) + query)`
     with `moved=legacy` added to the query.
   - Unclassified projects, and a project the user can't see, behave exactly as today (render
     Legacy / 404). Never redirect to the `unclassified` slug.
   - Use `redirect()` (307), not `permanentRedirect()` (308): a browser caches a permanent
     redirect, and a classification can still be removed or changed.
2. **Sub-paths map one to one.** Every legacy route has a classified twin with the same ID type:
   tabs (`tasks`, `tickets`, `milestones`, `files`, `notes`, `access`, `members`,
   `status_report`, `time_logs`, `overview`), `tasks/[taskId]` and `tickets/[ticketId]` (both
   `display_id` on both sides), `milestones/[milestoneId]`. `?folder=` / `?file=` deep links
   carry over unchanged. `/projects/legacy/<id>` (no sub-path) goes to the classified root.
3. **"Moved" toast.** A small Client Component in `[classification]/[projectId]/layout.tsx`:
   on mount, if `?moved=legacy` is present, `toast.info("This project moved to <Classification>.
   Update any bookmarks.")` (sonner), then remove the param with `window.history.replaceState`
   (not `router.replace`: these pages are `force-dynamic`, see task 359). Shows once per visit.
4. **Legacy listing:** no change. It already lists only projects without a classification.

## Out of scope

- Internal links that point at `/projects/legacy/…`. They get redirected anyway; rewriting them is
  not needed.
- The listing cards' `Day X/120` label for FlowForge projects not on the customer_phases engine
  (`programme_duration_days` is a column default and display-only for them). Separate task if wanted.

## Acceptance

- `/projects/legacy/435E8DCE-PROJ-01/tasks` → `/projects/flowforge/435E8DCE-PROJ-01/tasks`, toast
  shown once; reloading the new URL shows no toast.
- A task detail link and a `files?file=<uuid>` link on the same project land on the matching
  FlowForge page with the query kept.
- An unclassified legacy project still opens in Legacy with no redirect.
- A multi-classified project goes to its first allowed slug (same rule as the resolver).
- `npx tsc --noEmit` passes.

## Files

- `src/app/(hub)/projects/legacy/[projectId]/layout.tsx` (redirect)
- `src/app/(hub)/projects/[classification]/[projectId]/layout.tsx` (mount toast component)
- `src/app/(hub)/projects/[classification]/[projectId]/_moved-toast.tsx` (new, page-scoped)

## Baseline

- Code read (2026-12-09): `projects/legacy/[projectId]/layout.tsx` only recorded the view; no
  redirect existed, so `/projects/legacy/435E8DCE-PROJ-01/tasks` rendered the Legacy view although
  the project is FlowForge-classified. Not observed in a browser (local Hub needs a real sign-in).

## Implementation Notes

### What Changed
- Legacy `[projectId]` layout loads `getProjectShell()`; when the project has a classification it
  redirects (307) to `projectHref(tabs[0], projectId, <same sub-path>)` with the original query plus
  `moved=legacy`, built from `x-pathname`. Unclassified/unknown projects render as before.
- New `MovedToast` Client Component, mounted in `[classification]/[projectId]/layout.tsx` only for
  real classification slugs: on `?moved=legacy` it removes the param via `history.replaceState`
  and shows `toast.info("This project moved to <Classification>. Update any bookmarks.")`.

### Files Changed
- `src/app/(hub)/projects/legacy/[projectId]/layout.tsx` - redirect
- `src/app/(hub)/projects/[classification]/[projectId]/layout.tsx` - mount toast
- `src/app/(hub)/projects/[classification]/[projectId]/_moved-toast.tsx` - new toast component

### Deviations From Plan
- None. `tabs[0]` is used directly (same as `allowedProjectSlugs(tabs)[0]` when tabs is non-empty).

### Verification Run
- `npx tsc --noEmit` - PASS (no output)
- Browser acceptance (redirect, query kept, toast once, unclassified unchanged) - SKIPPED: the local
  dev server redirects to sign-in; Claude does not enter a real account password. Run by the user.

### Attempts That Failed
- None.

### Operator Steps
- None: merge is enough (no migration, no config).

## Quality Gate Notes

### Result
PASS

### Standards Review
- No blocking issues. Three files, all in scope; no dead code, no `any`, no debug logging.
- Redirect reuses `getProjectShell()` (request-`cache`d) and `projectHref()`; the `x-pathname`
  parsing mirrors the existing slug-correction redirect in `[classification]/[projectId]/layout.tsx`.
- Edge cases read through: no sub-path → project root; query-only path → query kept; missing
  `x-pathname` → project root with `moved=legacy` only; soft-deleted classified project → lands on
  the deleted-project view; hidden project for a developer → target layout/tabs 404 as before.
- Toast: Strict Mode double effect is safe (the second run no longer sees the param), and it is
  mounted only for real classification slugs and live projects. Uses the existing hub `<Toaster>`.
- Cost: every Legacy page load now runs the shell lookup (1–2 small queries). Acceptable.

### Deviations
- Medium: no acceptance criterion has an executed check yet. `tsc` passes, but redirect, query
  carry-over, one-time toast and the unclassified case were not observed (local sign-in needed).
  The path mapping is inline in a Server Component, so it has no pure-logic check. `test 592`
  must cover all four acceptance items in a browser.

### Required Fixes
- None.

## Test Notes

PASS — browser acceptance run 2026-12-09 on local dev, signed in. Items 1–3 plus no toast on reload
observed; multi-classified and `files?file=` not separately exercised. Report:
`_docs/testing/592-legacy-url-redirect-to-classification.md`.
