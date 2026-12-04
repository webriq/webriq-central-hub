# Test Report — 535: Projects nav panel layout, scroll, Recent, skeletons, streaming

**Date:** 2026-12-04
**Task:** `_docs/task/535-projects-nav-panel-layout-scroll-recent-perf.md`
**Result:** PASS with gaps. Two defects were found and fixed during this run; the checks listed under Skipped still need to be done.

## Environment
- Local dev server `http://localhost:3000` (`next dev`, already running), Chrome via Claude in Chrome. The account is the super_admin seen in the user's screenshots.
- Effective viewport 1920×889 (window resizes didn't change `innerWidth`/`innerHeight`; see Skipped).
- Migrations **196 and 197 are not applied** on this database. Evidence: customers picked in the panel never appear in Recent; Recent is built from `project_views` alone. Every check below therefore exercises the **fallback paths**.
- Measurements were taken with `javascript_tool` (DOM rects, scroll sizes, streamed-response timings). No git commands run.

## Static checks
| Command | Result |
|---|---|
| `npx tsc --noEmit -p .` | PASS (also re-run after the test-stage fixes) |
| `npx eslint` on changed folders | PASS |
| `npx tsx _docs/task/534-at-risk.check.ts` | PASS |
| `pnpm build` | PASS (implement stage; the first attempt failed on a temporary Google Fonts download) |

## Defects found and fixed in this run
1. **`<main>` still scrollable on By customer — FIXED.**
   - Observed: `main.scrollHeight` 1664 vs `clientHeight` 825; the page itself didn't scroll (`document` 945/945).
   - Cause: `RiskBadge`'s `sr-only` spans are `position: absolute`. Their containing block sat outside the panel's scroll container, so they escaped its clipping and stretched `<main>`'s scroll area (one per badge row).
   - Fix: `relative` on the `PanelList` scroller (`_nav-panel/_panel-list.tsx`).
   - Re-check: `main` 825/825, `document` 889/889.
2. **Customer-view skeleton didn't match the loaded view — FIXED.**
   - Observed: skeleton card 97px vs real 107.5px; heading top 149 vs 145.
   - Fix: `customers/_customer-view-skeleton.tsx` heights set to the measured real ones (name 27px, summary 20px + `mt-0.5`, pill `sm:h-9`, card rows 26/20/20px).
   - Re-check:

     | | Skeleton | Real |
     |---|---|---|
     | Heading (top / height) | 145 / 27 | 145 / 27 |
     | Pill (top / height) | 145 / 36 | 145 / 36 |
     | Card (top / height) | 210 / 108 | 210 / 107.5 |

## Results (acceptance criteria)
| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | By customer, many customers: no page-level scroll; panel reaches the bottom; only the list scrolls; main sidebar footer in place | PASS (after fix 1) | `document` 889/889; `main` 825/825; aside top 64, bottom 889 (= window bottom); list `client` 701 < `scroll` 953; sidebar bottom 889; screenshot `C:\Users\DWITE COBACHA\AppData\Local\Temp\claude-chrome-screenshots-IlkoKM\screenshot-1796368201997-0.jpg` |
| 2 | By product with 6 rows: panel to the bottom | PASS | aside 64→889 on `/projects/flowforge` and `/projects/stackshift-i` |
| 3 | Pinned search/filter and Status report/At risk switch | PASS | header block 48+76px stays put; only the list region (701px) scrolls; By product header = "Status report", "At risk only" |
| 4 | First paint ≈ one screen; +20 on scroll; no jump; search resets | PASS | 22 entries rendered for a 701px region (fit 21+4); scrolling to the end → all 45 entries (sentinel removed, last = "WMI Home Solutions"); entry heights exactly 28/48/36; search "dental" → scrollTop 0, filtered rows, empty Recent heading hidden |
| 5 | "N more" indicator: bounces, scrolls, hides at the end; top fade after scroll; none when everything fits | PASS | "Scroll for 26 more customers"; click scrolled 0→561 (≈0.8×701); `animation-name: bounce` only inside `@media (prefers-reduced-motion: no-preference)`; at the end no button, top fade present; By product (6 rows) has no indicator |
| 6 | Recent group: order + subtitles; falls back without 196; search filters Recent | PARTIAL — fallback only | 5 rows "Last opened: …" from `project_views`, above "All customers"; customer picks not shown because 196 isn't applied; search hid Recent when nothing matched |
| 7 | `customer_views` RLS; route 404 for an invisible customer | PARTIAL | `POST /api/v2/customers/<id>/view` → 204 (known), 404 (unknown id); beacon fired on an explicit pick (sessionStorage throttle stamp present). RLS not testable until 196 is applied |
| 8 | Skeleton → page without shift, expanded and collapsed; collapsed correct on hard reload | PASS (after fix 2) | panel skeleton vs real: width 224/224, title 48/48, header 76/76, list region 701/701, page title y 88/88. Collapse: attribute `collapsed`, width 48, **server HTML** has `data-projects-panel="collapsed"` after reload, and it carries to By product |
| 9 | Badges stream without moving rows; rows before badges | PASS / see note | Fixed `w-10` slots. By customer streamed order (warm, 3 runs): panel ~2.1–2.4s → risk ~3.0–3.2s → main area ~4.7–5.0s. Listing: rows and risk arrive together (~3.7–3.9s), because the listing query is the slower part, so badges never hold it up |
| 10 | With RPC: one call, counts equal the fallback | NOT RUN | 197 not applied |
| 11 | Timing vs pre-534 | NOT MEASURABLE HERE | No pre-534 build available (no git use). Dev-mode numbers above; Legacy listing for scale: ~1.6–3.0s to first content |
| 12 | Phones unchanged apart from Recent | NOT RUN | Window resize to 375 / 1280 didn't change the viewport in this browser session |

Other checks:
- **Project detail page** (`/projects/stackshift-i/82159826-PROJ-01/tasks`) inside the new `/projects` layout: renders, the wrapper's computed `display: contents`, no panel, no console errors.
- **StackShift I listing:** the right column scrolls (1292/825) while `<main>` stays 825/825. The sticky toolbar stays at top 64 and its shadow appears after scrolling, so `useScrollRoot` works. The panel's StackShift I count of 28 equals the listing's "28 StackShift I projects" (also a task 534 criterion).

## Observations (not defects)
- **Truncated names.** Customer names truncate early in the 224px panel ("Trident Roof S…"), because rows reserve a fixed 40px badge slot plus the count pill. If this bothers users, consider `w-64`.
- **Slow main area.** The By customer main area takes about 2.5s longer than the panel in dev mode: project list plus fallback signal queries for the selected customer. Applying 197 should shorten the signals part. Production timings will differ from dev.
- **Recent heading in the skeleton.** The panel skeleton starts its list with 36px rows, while the real list starts with the 28px "Recent" heading. Only the first few row positions in the list region differ; the panel box and header match exactly.

## Skipped / still to do
- Phone width (375×812) and a true 1280×800 viewport: use DevTools device emulation.
- After applying **196**: pick a customer, then check Recent shows it ("Viewed in panel") and that user A can't read user B's `customer_views` rows.
- After applying **197** (needs 163): confirm one `rpc/project_risk_signals` request per page, and that counts match the fallback on about 10 projects (including a multi-classified one).
- Reduced-motion emulation in DevTools (the CSS gate was verified directly).
