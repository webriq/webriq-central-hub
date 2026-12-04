# Test Report — 507: Projects listing shows the active phase for milestone-based projects
**Date:** 2026-12-02
**Task doc:** `_docs/task/507-listing-show-active-milestone-phase.md`
**Result:** PASS for everything testable before deploy. The grid-view check and the post-deploy checks are deferred (see Skipped / Deferred).

## Environment

- Local `pnpm dev` (Next.js 16) at `http://localhost:3000`, using the same Supabase project as
  production (`tgjpkyiywktjktbsxcyr`). The code under test was unchanged between the implement stage
  and this report.
- Browser: Claude in Chrome, signed in as a super_admin account.
- Baseline: hub.webriqs.com (production, before this change), read on 2026-12-02 during task 506.

## Static checks (re-run in this stage)

| Check | Command | Result |
|---|---|---|
| AC1 typecheck | `npx tsc --noEmit` | PASS: 0 errors outside `.next/`. The only errors are the stale `.next/types/validator.ts` `stackshift-orders` entries, also present at baseline |
| Lint | `npx eslint "src/app/(hub)/projects/_v2-listing/_load-list-data.ts" "src/app/(hub)/projects/_v2-listing/_project-card-parts.tsx" "src/app/(hub)/projects/_v2-listing/_onboarding-list.tsx"` | PASS |
| AC5 dashboard API untouched | `grep -c "active_milestone" src/app/api/onboarding/projects/route.ts` | PASS: `0`. The route still returns only the programme phase, so the PM and marketing dashboard buckets can't change. This is weak evidence (source check). A dashboard behaviour check isn't needed, because the route file has no change at all |

## Browser checks (local, signed in, list view)

These ran during the implement stage on the same code. Page text came from `get_page_text`, and a
screenshot confirmed the chip colours.

| # | Page | Baseline (prod, before) | Now (local, after) | Result |
|---|---|---|---|---|
| AC2 | `/projects/stackshift-ii` | Valli Website: "Onboarding". UFP International: "Onboarding" | Valli Website: **Build Phase** (grey chip). UFP International: **Build Phase** (grey chip) | PASS (failed at baseline) |
| AC3 | `/projects/stackshift-ii` | Baoase: "Onboard · Handover ~Sep 28" | unchanged: orange "Onboard" chip and "· Handover ~Sep 28" | PASS |
| AC3 | `/projects/stackshift-access` | Shelly Beach House: "Migrate & Rebrand" | unchanged | PASS |
| AC4 | `/projects/stackshift-access` | Dino, Sophie, Adriani, Backed by the Bolt: "Onboarding" | unchanged: "Onboarding" (Dino has phases but none active; the other three have none) | PASS |
| extra | `/projects/stackshift-ii` | Salas Ayala (Test): "Onboarding" | unchanged | PASS |

## Skipped / Deferred

- **AC2 grid view: SKIPPED.** Switching to grid view saves the user's view preference (task 482), so
  it wasn't toggled. Grid (`_project-card.tsx:83`) and list (`_project-row.tsx:83`) render the same
  `ProjectPhaseLine`. Check it after deploy, or locally with a test account.
- **Post-deploy AC2–AC4 on hub.webriqs.com: DEFERRED.** This needs a deploy. Step: open
  `/projects/stackshift-ii` and confirm UFP International and Valli Website show "Build Phase". Then
  open `/projects/stackshift-access` and confirm Shelly Beach House still shows "Migrate & Rebrand"
  and the rest show "Onboarding".
- No PM-role session was tested. The new read uses the session client, and `project_phases` read RLS
  is the same one the existing programme-phase query already depends on.
