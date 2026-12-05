# 555: Dashboard layout shift: new tab after the fade, and phone/tablet widths (554 follow-ups)

**Created:** 2026-12-05
**Priority:** LOW
**Type:** Enhancement (layout shift), follow-up to 554
**Status:** Implemented by developer-2 (2026-12-05, worktree `hub-dev2-555-dashboard-cls-narrow`); in QA. Browser check waits on the QA login. QA to measure: a tiles height saved at 360 px reserving space on a later 1440 px visit.
**Source:** QA of 554 (2026-12-05), gaps 1 and 2.

## Facts
1. **New tab after the fade:** 0.42 shift at 1440×900, 0.28 at 1440×2400.
   - The `hub-dashboard-greeting-until` cookie is browser-wide, so the server skips the placeholder.
   - sessionStorage is per tab and empty in a new tab, so `use-greeting` shows the greeting again and the header grows from 36 to 55 px. The tab's second load is 0.
   - Suggested fix: when sessionStorage has no timestamp but the cookie is a valid past value, use cookie − 180000 as `shownAt`, so every tab in the session agrees.
2. **Narrow widths, repeat visit:** 393 px 0.22, 768 px 0.16/0.12, 360 px 0.22, 430 px 0.23 (before 554: 0.72, 0.60/0.49).
   - The placeholder header is 55 px, but the real one is 107 px: the greeting wraps the Export button onto a new line. The header then grows to 126 px when the "· N clients · N running late" counts arrive.
   - The 4-tile row grows from 142 to 258 px at 393 px (231 px at 768 px): "of N total" and the late names wrap past the 2-line reserve.

## Change
- Fix 1 as suggested, or better.
- For 2, use per-breakpoint reserves, or a layout that doesn't wrap differently between the placeholder and the real content (e.g. reserve the counts line, and keep the Export button position stable). Static Tailwind classes only.

## Pass criteria
- New tab after the fade: CLS ≈ 0 at 1440×900.
- Repeat visit at 360/393/430/768: CLS < 0.05, with no page overflow.
- 1440 results from 554 unchanged (0). No hydration errors. tsc + webpack build pass. Look-only checks.
