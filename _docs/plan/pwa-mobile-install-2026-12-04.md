# Plan: PWA mobile install (make the Hub installable and usable on phones)

**Created:** 2026-12-04
**Status:** APPROVED 2026-12-04. Allen: logo supplied, pinch-zoom yes, install hint in the sidebar footer, Task D later, order C → A → B. Tasks: 543 (C, manager), 544 (A, developer-1), 545 (B, developer-2). No task assigned yet; becomes task 543+ once approved.
**Requested by:** Allen ("check the current PWA setup so it can be accessible to mobile", "put it on plan first").

---

## 1. Current setup (checked 2026-12-04, live on hub.webriqs.com after PR #2 / 9e96329)

| Piece | Where | State |
|---|---|---|
| PWA plugin | `next.config.ts` — `@ducanh2912/next-pwa` 10.2.9 (webpack only) | `dest: public`, disabled in dev, `cacheOnFrontEndNav`, `aggressiveFrontEndNavCaching`, `reloadOnOnline`, `fallbacks.document: /offline`, `customWorkerSrc: worker` |
| Build | `package.json` — `next build --webpack` (task 521) | SW regenerated every deploy. Live buildId `build-TfctsWXpff2fKS`, 586 precache entries, all 200 (QA 2026-12-04) |
| Offline page | `/offline`, public via `src/proxy.ts` (task 522) | 200 signed out; precached; offline navigation falls back to it |
| Service worker | `skipWaiting()` + `clientsClaim()` | New version takes over on next visit. Side effect: one reload on first visit (QA note) |
| Runtime caching | plugin defaults, 18 rules | `pages`, `pages-rsc`, `apis` (NetworkFirst → may show cached API data offline), static assets, fonts, images |
| Custom worker | `worker/index.ts` | IndexedDB queue for offline `POST /api/orchestrate` only (replayed on `sync` / `online`); `push` + `notificationclick` handlers, icon `/logo.png` (48×48) |
| Manifest | `public/manifest.json`, linked from `src/app/layout.tsx` | name "WebriQ Central Hub", short_name "Hub", `display: standalone`, `orientation: portrait-primary`, `start_url: /`, theme/background `#0F172A`, `screenshots: []` |
| Manifest icons | `public/icons/icon-192.svg`, `icon-512.svg` | **SVG only, placeholder** (cyan "W" on navy, ~300 bytes), `purpose: "any maskable"` |
| iOS meta | `layout.tsx` `appleWebApp` | `apple-mobile-web-app-capable`, title "Hub", status bar `black-translucent` — present |
| Apple touch icon | — | **Missing** (`/apple-touch-icon.png` → 404) |
| Viewport | `layout.tsx` `viewport` | `maximumScale: 1` → **pinch-zoom disabled** |
| Generated files | `public/sw.js`, `workbox-*.js`, `worker-*.js`, `fallback-*.js`, `swe-worker-*.js` | **Tracked in git**; Vercel regenerates them; local builds dirty them every time |
| Brand assets | `public/logo.png` 48×48, `public/assets/logo_*.png` (wide logos / tiny marks) | **No square logo ≥ 512px** in the repo |

## 2. Gaps (what stops it feeling like an app on phones)

| # | Gap | Effect | Severity |
|---|---|---|---|
| G1 | No apple-touch-icon | iPhone "Add to Home Screen" uses a page screenshot as the icon | HIGH (iOS) |
| G2 | Manifest icons SVG-only, placeholder, `any maskable` combined with no safe-zone padding | Some Android launchers skip/blur it; maskable crop can cut the "W"; not the WebriQ brand | HIGH (Android) |
| G3 | `maximumScale: 1` | Users can't pinch-zoom — accessibility failure (WCAG 1.4.4) | MEDIUM |
| G4 | No install entry point in the Hub | Users must find "Add to Home Screen" / "Install app" themselves; iOS has no prompt at all | MEDIUM |
| G5 | Generated SW files tracked in git | Repo noise; every build dirties `public/`; stale copies in git | LOW (dev hygiene) |
| G6 | `apis` runtime cache is NetworkFirst with no offline indicator | Offline users can see stale data without knowing it | LOW (decide) |
| G7 | Push notification icon `/logo.png` is 48×48; no `badge` | Blurry notification icon; Android shows a generic badge | LOW |
| G8 | `screenshots: []` in manifest | Chrome shows the plain install dialog instead of the richer one | LOW (cosmetic) |
| G9 | Splash screens on iOS | iOS shows a blank screen while launching (needs `apple-touch-startup-image` per device size) | LOW (optional) |

## 3. Proposed work, split into tasks

### Task A — Real app icons + zoom (G1, G2, G3, G7) — core fix
- From a square WebriQ mark (Allen supplies; see 5.1), generate PNGs into `public/icons/`:
  - `icon-192.png`, `icon-512.png` (`purpose: "any"`)
  - `icon-maskable-512.png` (logo inside the 80% safe zone, `purpose: "maskable"`)
  - `apple-touch-icon.png` 180×180 (no transparency, background `#0F172A`)
  - `badge-72.png` monochrome for notifications
- `manifest.json`: PNG icons first, keep SVG as an extra `any` entry; split `any` / `maskable`.
- `layout.tsx` metadata: `icons.apple: "/icons/apple-touch-icon.png"`.
- `layout.tsx` viewport: remove `maximumScale: 1` (keep `width`, `initialScale`). Check that no input zooms the page on iOS focus (inputs ≥ 16px font), since that's usually why `maximumScale` was added.
- `worker/index.ts`: notification `icon` → `/icons/icon-192.png`, add `badge`.
- Pass criteria: Lighthouse/Chrome DevTools "Installable" with no icon warnings; Android Chrome shows "Install app" with the WebriQ icon; iPhone Safari "Add to Home Screen" shows the WebriQ icon and opens full-screen; pinch-zoom works; no input-focus zoom regression at 360.

### Task B — Install hint in the Hub (G4)
- Small, dismissible "Install the Hub" card for signed-in users on phones only, not already installed (`display-mode: standalone` false):
  - Android/Chrome: button that calls the saved `beforeinstallprompt` event.
  - iOS Safari: one line "Tap Share → Add to Home Screen" (no programmatic prompt exists).
- Dismissal remembered per device (`localStorage`, try/catch). Placement: sidebar footer or dashboard top — decide in 5.3.
- v2 styling (`isDark` + `cn()`), lucide icons, `aria-label`s.

### Task C — Stop tracking generated SW files (G5)
- `git rm --cached` the five generated files, add them to `.gitignore` (`public/sw.js`, `public/workbox-*.js`, `public/worker-*.js`, `public/fallback-*.js`, `public/swe-worker-*.js`).
- Verify Vercel still builds and serves `/sw.js` (it's generated at build time, so it should). Manager does the git part (developers never commit).

### Optional — Task D (G6, G8, G9)
- Offline banner ("You're offline — showing saved data") when `navigator.onLine` is false.
- 2–3 manifest screenshots (phone + desktop).
- iOS splash images.

## 4. Order and risk
1. **C first** (smallest; removes the build noise every other task hits).
2. **A** (biggest user-visible win; needs the logo).
3. **B** (depends on A — no point prompting an install with a placeholder icon).
4. D only if asked.

Risks: icon changes are cached by phones — already-installed users may keep the old icon until they reinstall. Removing `maximumScale` can bring back iOS input-focus zoom on inputs below 16px; Task A checks it. No database or migration changes in any task. All QA on production is look-only (install / open / dismiss only).

## 5. Decisions needed from Allen
1. **Logo — DECIDED 2026-12-04:** Allen supplied `/Volumes/SSD_256/polo design/Logo - logomark.png` (780×779 PNG, RGBA, round glossy "W" mark with transparent corners; "resize if needed"). Task A copies it into the repo as the master (`public/icons/source/logomark.png`, padded to 780×780) and generates every size from it:
   - `icon-192.png`, `icon-512.png` (`any`): the circle as-is on a transparent background.
   - `icon-maskable-512.png`: circle scaled to ~80% (safe zone) on a solid `#0F172A` square — no transparency.
   - `apple-touch-icon.png` 180×180: circle on solid `#0F172A` (iOS fills transparent corners with black otherwise), small margin so the round mark isn't clipped by iOS rounding.
   - `badge-72.png`: monochrome white "W" silhouette on transparent (Android badges ignore colour). If a clean silhouette can't be made from the glossy mark, skip the badge and report.
   - `favicon.ico` stays as is unless Allen asks.
   - The SVG placeholders `icon-192.svg` / `icon-512.svg` are removed from the manifest (they're not the brand).
2. **Pinch-zoom:** OK to re-enable (recommended)?
3. **Install hint:** yes/no; and where — sidebar footer (always visible, small) or a one-time card on the dashboard?
4. **Task D:** include the offline banner / screenshots / splash screens now, or later?
5. **Order:** C → A → B as above?
