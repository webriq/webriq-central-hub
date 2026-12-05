# Production check of PR #1 (tasks 506-517), 2026-12-03

QA, look-only, in a fresh Playwright profile logged in by Allen. The account has the **Developer** role. Deployment `dpl_CsD4TfPACNiHNALjybBrqhHDcQUp` (Turbopack); 513 features are live, so the merge is deployed. Task 518 (411dd64) is not in PR #1.

| Task | Result |
|---|---|
| 506 Status filter "All" | PASS (stackshift-i and legacy) |
| 507 Unread orange | PASS 2026-12-04 (Super Admin): row dot, "N new" pill, idle and active chip, sidebar badge and collapsed-sidebar dot all #FB914E (pill/idle text #A94A0E), 360-1440 |
| 508 Online status | PASS (360-1440) |
| 509/510 Translate/Copy | PASS (toolbar inside the card, 44px below md; Copy works; Translate not clicked) |
| 511 Files uploader | PASS 2026-12-04 on the customer asset list (WRQ-CUST-43578044: 45 rows, "by April T/Bert B/Niña B/Unknown", 360-1440, nothing clipped). Not checked: project Files tab (its GET /assets/folders provisions folders, so QA blocked it); Drive empty for this account |
| 512 Phone layout | PASS (Description card full width 360-1440, customer page fits); New Project button hidden for Developer |
| 513 Phone follow-ups | PASS (44px header buttons below md, ⌘K closes the drawer) |
| 514 Attachment uploader | PASS 2026-12-04: task tiles "by Unknown" (F250DE4B01-T0070, 405AC41301-T0007), ticket F250DE4B01-TKT0001 "by Niña B", inbox ef75d61f "by sarah.molegraaf@…", 360-1440, no clipping |
| 515 Inbox conversation | PASS 2026-12-04: one column with thread first below lg, header rows fit with date visible, tiles 2/3/2/4 columns, no page scroll |
| 516 Inbox list + composer | PASS 2026-12-04: stacked rows below xl with every value inside, grid at 1280+; Status select, mail and composer controls 44px below md |
| 517 Inbox polish | PASS 2026-12-04: contact `title`, Status filter 44px below md (32 at md+), chip "×" hit area 27x43, Cc/Bcc 44px |

Round 2 (2026-12-04) was done as Super Admin (Danessa, logged in by Allen), look-only, with non-GET requests blocked except the project "view" POST. Pre-existing, not PR #1: production `/desk/inbox` pages throw React hydration error #418. The client-side `Intl.DateTimeFormat` in `_inbox-table.tsx` / `_conversation-thread.tsx` sets no `timeZone`, so the server (UTC) and browser dates differ. The same code is on main.

- No console errors.
- New finding: `/projects/legacy` overflows sideways (354/349 at 360, 705/493 at 768). Task 520.
- Finished 2026-12-04 with a Super Admin session (see round 2 above).
