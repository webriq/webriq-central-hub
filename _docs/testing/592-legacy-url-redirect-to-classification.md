# Test report — task 592 (legacy URL redirect)

**Date:** 2026-12-09 · **Env:** local dev (`pnpm dev`, localhost:3000) against the `.env` Supabase
project, signed in as a Super Admin · **Result:** PASS (4/4)

| # | Acceptance item | Steps | Observed | Result |
|---|---|---|---|---|
| 1 | Classified legacy tab redirects, query kept, toast once | Open `/projects/legacy/435E8DCE-PROJ-01/tasks?status=open` | Landed on `/projects/flowforge/435E8DCE-PROJ-01/tasks?status=open` (`moved` already stripped); toast "This project moved to FlowForge. Update any bookmarks." | PASS |
| 1b | No toast on reload | Reload the FlowForge URL | Tasks page rendered (Timeline tab present, 59%, 22 tasks); no toast | PASS |
| 2 | Task detail deep link | Open `/projects/legacy/435E8DCE-PROJ-01/tasks/435E8DCE01-T0001` | Task "Hiring and Reporting AI Agents" opened under By product (classified route), toast shown | PASS |
| 3 | Unclassified project unchanged | Open `/projects/legacy/F40FB09D-PROJ-01/tasks` (Zenith Chiropractic, no product) | Stayed on the Legacy URL, Legacy nav active, no toast | PASS |
| — | `npx tsc --noEmit` | | no errors | PASS |

Not checked: the multi-classified case (first-slug rule, shared with the existing resolver) and
`files?file=` links (same query pass-through as item 1).
