# Production check after PR #3 (tasks 543–548), 2026-12-04

**Deployed site:** https://hub.webriqs.com (build `TfctsWXpff2fKS`), signed-out checks.
**545 and 547:** checked on a localhost `next start` build of allen-branch 48e9e03, which is the merged code plus 550, against production data. Allen has no OTP for the admin login on production, so these weren't checked on the deployed site.
**Rules:** look-only, every non-GET aborted, 0 console or hydration errors. QA typed no credentials (local Danessa session).

| Task | Result | Detail |
|---|---|---|
| 543 generated SW files untracked | PASS (prod) | `/sw.js`, the workbox, fallback and worker chunks return 200. All 588 precache URLs return 200. A real SW install at 393 activated with scope `/`, 588 entries including `/offline`. |
| 544 PWA icons, zoom | PASS (prod) | The manifest has only PNG icons: 192 any, 512 any, 512 maskable (sizes confirmed). apple-touch-icon is 180×180. The viewport has no `maximum-scale`. The old SVG icons return 404. |
| 545 install hint | PASS (localhost build) | 360/393 Android (simulated `beforeinstallprompt`): the "Install app" strip shows in the drawer footer, × is 44×44, no overflow. iOS UA: shows "Tap Share, then Add to Home Screen". At 1440 with a mouse and on the collapsed rail: hidden. A real-Android check is still open. |
| 546 review fixes | PASS (prod) | `POST /api/reply` signed out → **503**, so **`REPLY_SECRET` is not set in Vercel** (fail-closed as intended). No Hub code calls it. An external caller would need the secret set in both places. |
| 547 StackShift desk dates | PASS (localhost build) | No #418 on outbox, parity or step-down. Dates are local (Manila 6:02 PM vs UTC 10:02 AM). Step-down has no sign-offs, so no dates to show. |
| 548 role guards | PASS (prod) | Signed out: revert, reclassify and the KB list all → 401. |
