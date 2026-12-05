# 544: Real app icons for phones (WebriQ logo) + pinch-zoom back on

**Created:** 2026-12-04
**Priority:** HIGH (iPhone home-screen icon is a screenshot today; Android icon is a placeholder)
**Type:** Enhancement (PWA)
**Status:** QA PASS 2026-12-04 (round 2). Committed to `allen-branch` (2026-12-04), pushed. **Merged to `main` in PR #3 (bbba2f3), 2026-12-04.**
**Plan:** `_docs/plan/pwa-mobile-install-2026-12-04.md` (Task A, decisions 5.1 and 5.2).
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev1-pwa-icons`, created from `allen-branch` before touching any file. `.env.local` is symlinked, never copied.

---

## Problem
- `/apple-touch-icon.png` → 404, so iPhone "Add to Home Screen" uses a page screenshot.
- `public/manifest.json` icons are SVG-only placeholders (`icon-192.svg`/`icon-512.svg`, a cyan "W"), with `purpose: "any maskable"` and no safe-zone padding.
- Push notifications use `/logo.png` (48×48) and no badge (`worker/index.ts`).
- `src/app/layout.tsx:35` `maximumScale: 1` blocks pinch-zoom (accessibility).

## Source logo (Allen, 2026-12-04)
`/Volumes/SSD_256/polo design/Logo - logomark.png` — 780×779 PNG, RGBA, round glossy "W" mark with transparent corners. "Resize if needed." Copy it into the repo as `public/icons/source/logomark.png` (pad to 780×780, don't stretch). Generate the sizes with `sips` (macOS) or `sharp` (already a Next dependency) — no new package. Report the command/script used; if it's a script, keep it under `scripts/` so the icons can be regenerated.

## Fix
1. Icons in `public/icons/`:
   - `icon-192.png`, `icon-512.png` — the round mark as-is, transparent background (`purpose: "any"`).
   - `icon-maskable-512.png` — mark scaled to ~80% (inside the maskable safe zone) centred on a solid `#0F172A` square, no transparency (`purpose: "maskable"`).
   - `apple-touch-icon.png` 180×180 — mark on solid `#0F172A` with a small margin, no transparency.
   - `badge-72.png` — white "W" silhouette on transparent, for Android notification badges. If a clean silhouette can't be made from the glossy mark, skip it and report.
2. `public/manifest.json`: replace the SVG entries with the PNGs above (separate `any` and `maskable` entries, correct `sizes` and `type`). Don't change name/colours/start_url/display.
3. `src/app/layout.tsx` metadata: `icons: { apple: "/icons/apple-touch-icon.png" }` (keep the existing `favicon.ico` working).
4. `src/app/layout.tsx` viewport: remove `maximumScale: 1`. Then check iOS doesn't zoom on input focus: any input/textarea/select below 16px font on phones is a regression risk — list the ones you find (sidebar search, composer, forms) and report before changing anything.
5. `worker/index.ts`: notification `icon` → `/icons/icon-192.png`, add `badge: "/icons/badge-72.png"` (if made).
6. Delete `public/icons/icon-192.svg` / `icon-512.svg` only if nothing else references them (grep).

## Plan (developer-1, approved 2026-12-04)
- `scripts/generate-pwa-icons.mjs` (sharp, already installed) reads `public/icons/source/logomark.png` (padded to 780×780) and writes the five icons above. The badge comes from a luminance threshold and is skipped if it isn't clean.
- `manifest.json` gets separate `any` (192, 512) and `maskable` (512) PNG entries. `layout.tsx` gets `icons.apple` and loses `maximumScale`. `worker/index.ts` icon and badge are updated. The SVGs are deleted after a re-grep.
- **iOS focus-zoom (manager decision):** about 159 files render inputs, many below 16px (`text-xs`/`text-sm`/`text-[13px]`).
  - Instead of auditing every file, one unlayered rule goes in `globals.css`: `@media (max-width: 767px) { input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select { font-size: 16px } }`.
  - Rationale: iOS Safari already ignores `maximum-scale` for pinch, so the old setting only blocked Android pinch and iOS focus-zoom. With the rule, zoom works everywhere and there is no focus-zoom.
  - Rich-text (contenteditable) editors are listed, not changed.
  - Layout re-check at 360 on the sidebar search, the Desk composer and filters, the time-log forms (540), the create-task modal, and the filter multi-selects.

## QA round 1 (2026-12-04): FAIL on one item
- PASS:
  - The manifest has no errors and installability passes. The 192/512 `any` and 512 `maskable` icons are PNG. The maskable and apple-touch icons are opaque on `#0F172A`, with the whole W inside the safe zone.
  - The apple-touch-icon link returns 200. The viewport has no `maximum-scale`.
  - SW precache: 588 entries, all 200, including the four PNGs. The SVGs and `source/logomark` return 404.
  - 16px rule: every input/textarea/select on 8 pages at 360/393/430 is 16px, 1440 is unchanged, and checkboxes are unchanged.
  - Layout: no sideways scroll on any page. 540 still passes (the times row sits 6px lower because the fields are h38). The create-task modal and the leave form fit.
  - No hydration or app errors.
- FAIL: the /desk/tickets Assignee dropdown at 360 spans 118..378 (18px past the edge). This bug predates 544: `projects/_shared/_use-popover-position.ts` clamps with `offsetWidth` measured before the 260px width is applied. Sent back to clamp with the final width, in both copies of the hook (the dashboard/timelogs copy too).
- Round 2 fix: `projects/_shared/_use-popover-position.ts:37` `panelWidth = Math.max(offsetWidth, width)`. The `dashboard/timelogs` copy has no horizontal clamp at all, so there was nothing to fix and it is unchanged. `projects-old/` has the same bug, but that tree is left alone (candidate). Server PID 43467 on 3205.
- Accepted (cosmetic): "20 per page" now reads larger than its neighbours on phones. Search placeholders cut off a few more characters. The ProseMirror composer stays 13px (contenteditable, not covered by the rule).

## Round 2 result (2026-12-04): PASS
- /desk/tickets Assignee at 360: 92..352 (was 118..378). The search box is fully visible. 393/430 are unchanged at 32..292. The Project dropdown and the /dashboard/tasks filters fit. 1440 is unchanged. The task row menu at 1440 is fine. No console errors.

## Implementation Notes

> **Simplify Review:** PASS
> **Reviewed:** 2026-12-04

The change set:
- 4 PNG icons generated by `scripts/generate-pwa-icons.mjs` (sharp is resolved through Next, so no new package) from `scripts/assets/pwa-logomark.png`.
- Manifest entries switched to PNG; `icons.apple` added; `maximumScale` removed.
- A 16px field rule on phones in `globals.css` (unlayered).
- The worker notification icon now points to the new PNG.
- The popover clamp fixed in `projects/_shared/_use-popover-position.ts`.

Deviations (minor):
- No badge icon: the glossy mark has no clean silhouette.
- The master logo lives in `scripts/assets/` instead of `public/icons/source/`, so it isn't served or precached.
- The popover fix is extra scope that QA found, needed by the 16px rule.

## Pass criteria
- Chrome DevTools → Application → Manifest: no icon warnings; installability OK; maskable preview shows the whole "W".
- `/apple-touch-icon` link present in the page head; the PNG loads (200).
- Phone emulation at 360: pinch/zoom allowed (no `maximum-scale` in the viewport meta); no layout change; no input-focus zoom regressions reported.
- No console errors. `npx tsc --noEmit` and `pnpm build` pass (`--webpack`, PWA step present).
- Look-only against production data.

## Process
1. Create the worktree. Report the plan (files, how you generate the icons, the sub-16px inputs). Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, then `next start` (a production build — the PWA is disabled in dev) on 3200-3249, PID to the manager.
4. Report: worktree, branch, `git diff --stat` (binary icons listed), what was checked. Exclude regenerated `public/sw.js`/workbox files. No commit, push or PR.
