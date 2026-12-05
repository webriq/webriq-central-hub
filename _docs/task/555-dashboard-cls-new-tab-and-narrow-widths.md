# 555: Dashboard layout shift: new tab after the fade, and phone/tablet widths (554 follow-ups)

**Created:** 2026-12-05
**Priority:** LOW
**Type:** Enhancement (layout shift), follow-up to 554
**Status:** QA PASS 2026-12-05 (after the phone-width rework). Committed to `allen-branch`, waiting for the next PR.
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

## Rework (2026-12-05, Allen's phone screenshot of :3273, ~400 px)
Returned to developer-2 before QA finished. These problems were there before 555 (they come from main), but 555 ships them:
- The stat tiles stay `grid-cols-4` at every width. Each tile ends up ~85 px wide and ~510 px tall, labels wrap word by word, and the icon badges stick out past the tile edges.
- The 120-Day Programme rows clip the day pill and phase chip at the card edge.

Expected: 2 tile columns below `sm`, badges kept inside the tile, programme rows that wrap with no clipping and no horizontal overflow. Check at 360/393/430/768/1440 px, then re-measure the tiles-height reserve.

### Rework implementation (developer-2, 2026-12-05)
- **`pm-dashboard.tsx`:**
  - wrapper `px-4 sm:px-8`;
  - stat tiles `grid-cols-2 md:grid-cols-4`, labels and notes `wrap-break-word`, badges `shrink-0`;
  - programme rows use the shared `PROGRAMME_ROW` (`grid-cols-1` below md, `md:grid-cols-[210px_1fr_auto]` from md up). The arbitrary value is a static class replacing the old inline style, so md+ is unchanged. Chips use `flex-wrap`.
  - Clients/Reminders and the 3-card row stack below lg.
- **`(overview)/loading.tsx`:** same grids as the real page.
- **`marketing-dashboard.tsx`:** KPI row `grid-cols-2 md:grid-cols-4`; body `flex-col lg:flex-row`.
- **Tiles reserve per layout:**
  - cookies `hub-dashboard-tiles-h-narrow` (below 768) and `hub-dashboard-tiles-h-wide` (768 and up), digits only, 96–600; CSS `min-h-(--tiles-min-h-narrow) md:min-h-(--tiles-min-h-wide)`;
  - the old `hub-dashboard-tiles-height` is dropped in the legacy cleanup.

## QA (2026-12-05): PASS 7/7 (rework)
Local `next start` :3273, Danessa session, look-only.
1. **Layout at 360/393/430/768/1440:**
   - no horizontal overflow;
   - tiles 2/2/2/4/4 columns, badges inside the tiles;
   - programme rows: 0 clipped, stacked below md;
   - Clients/Reminders and the 3-card row stacked below 1024.
2. **CLS on repeat visit, after the fade and on a new tab:** ≤ 0.005 at every width. A cold first visit (not a criterion) measured 0.03 at phone widths, 0.29 at 768 and 0.48 at 1440.
3. **Reserve across widths:** the narrow and wide values never leak into the other layout. No gap, no shift.
4. **Bad cookies** (abc, 95, 601, 139px, -1, …) skip the reserve; 96 and 600 are accepted. The old cookie is ignored and never written back.
5. **Marketing layout:** correct by code read.
6. **Skeleton vs the real page at 400 px:** identical height (836 px).
7. **Errors:** no console or hydration errors.

**Not blocking:** at 768 px with the sidebar expanded, the 4 tiles are ~110 px wide and their labels wrap to 3–4 lines, with no clipping. Optional follow-up: switch to 4 columns at lg instead of md. Also optional: a cold-first-visit default reserve (more default programme rows, a default tile height); this needs Allen's call.

