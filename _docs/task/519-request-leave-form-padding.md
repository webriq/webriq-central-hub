# 519: Request leave form has no inner padding

**Created:** 2026-12-03
**Priority:** MEDIUM (visible on production; Allen reported it with a screenshot)
**Type:** UI bug fix
**Status:** Closed 2026-12-03, no code change: production renders the form correctly in a fresh browser (QA, Allen's login). Allen's view was a stale client cache. Worktree hub-dev1-leave-form unused.
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev1-leave-form`, created from `allen-branch` before touching any file. `.env.local` is symlinked, never copied.

---

## Problem (Allen, 2026-12-03, production `hub.webriqs.com/hr/my-leave`, desktop ~1440)
In the "Request leave" card on My leave, the form body has no horizontal padding:
- The labels (Leave type, First day, Last day, Reason, Tell teammates), the inputs, the Half day checkbox, the helper line and the orange Request leave button all sit flush against the card's left and right borders.
- The card title "Request leave" is indented correctly (~21px), so the body is out of line with its own header.
- The Leave credits and My requests cards next to it are padded correctly.

## Notes
- `src/app/(hub)/hr/my-leave/_request-form.tsx:54` already has `<form className="flex flex-col gap-4 p-[18px]">`, and `main` has the same code. So find out why the padding does not apply on screen: a parent or global rule, a wrapper with `p-0` or `[&>*]` overrides, the `sticky` card container (:53), or the class not being generated. Report the cause before fixing.
- Fix at the cause. Match the other cards' padding (and scale values over arbitrary `[..px]` where it is a new value). Tailwind only, v2 `isDark` + `cn()`, no `dark:`.
- Check the shared HR pieces this form uses (`hr/_components/field.tsx`, `date-field.tsx`, `_team-emails-input.tsx`) and any other HR form that might have the same problem (report, fix only if the cause is shared).
- Phone widths: with 512's layout the card stacks below lg; it must also look right at 360/393/430/768.

## Pass criteria
- `/hr/my-leave` at 1440, 1280, 1024, 768, 430, 393, 360: every label, field, the Half day row, the helper text and the Request leave button sit inside the card with the same left/right inset as the card title; no field touches the card border; no horizontal scroll.
- The rest of the page (credits, My requests) unchanged.
- No console or hydration errors. `npx tsc --noEmit` and `pnpm build` (`--webpack`) pass.

## Process
1. Create the worktree first. Investigate and report the cause (file:line) and the fix. Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, dev server on 3200-3249 with `next dev --webpack`, PID to the manager.
4. **Read-only against production: never click Request leave (it creates a real leave request and emails teammates). Don't pick dates, type a reason or add a teammate email.** Looking at the empty form is enough.
5. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Diagnosis (2026-12-03): no code cause found; on hold for Allen's browser check
- Developer-1: the form has `p-[18px]` (since 2026-10-07), the class is generated, and no rule overrides it. Other HR forms are in modals and don't share the setup.
- QA on developer-1's server (same code as allen-branch and main): the form is padded 18px at every width from 360 to 1440, and labels, fields and the button line up with the title (19px from the card edge).
- QA on production, anonymous static files only: the CSS contains `.p-\[18px\]{padding:18px}` in `@layer utilities`, and no unlayered rule sets padding. All HR-only arbitrary classes are present, so the deployed CSS includes the current HR code. QA could not open /hr/my-leave on production (no session).
- Likely cause: a stale cache in the browser. Production is a **Turbopack** build (`globalThis.TURBOPACK` chunks): `package.json` "build" lacks `--webpack` (codebase review C4). So the PWA `sw.js` is not regenerated. Production serves an old `sw.js` that precaches webpack CSS files which now 404, and keeps StaleWhileRevalidate caches for pages and CSS, so an old page/CSS pair can be shown.
- Next: Allen checks in a private window, or unregisters the service worker and clears site data. If padded there, no code change for 519, and the fix is the build script (C4, separate task). If still flush, inspect the `<form>` computed padding.

## Production check (2026-12-03, Allen logged in in QA's fresh Playwright profile): no code fix needed
- /hr/my-leave on production at 1440 and 360: the form is padded 18px (`p-[18px]` in layer utilities wins over preflight), and every label, the select and the button sit 19px from the card edge, in line with the title. No horizontal scroll. Screenshots: `.playwright-mcp/qa519/prod-1440.png`, `prod-360.png`.
- Deployment `dpl_CsD4TfPACNiHNALjybBrqhHDcQUp` (Turbopack chunks). No service worker registered or controlling in the fresh profile.
- Conclusion: Allen's flush view is client-side (an older deploy still loaded, or the old PWA service worker/caches). Fix on his side: hard reload, or unregister the service worker + clear site data. If still flush, compare the `dpl=` id on the CSS link.
- Root cause to fix separately: the build script lacks `--webpack`, so sw.js is stale (codebase review C4; proposed task 520).
- 2026-12-03, developer-2: `pnpm exec next build --webpack` on allen-branch (411dd64) **fails** (exit 1, "Errors: 1"; the captured log has only the summary). `pnpm build` is plain `next build` (Turbopack), and every "build passes" report from the developers so far has been that Turbopack build. So adding `--webpack` to the build script (proposed task 520) first needs the webpack build error found and fixed, or the next deploy breaks. A webpack build also rewrites the tracked `public/sw.js`.
