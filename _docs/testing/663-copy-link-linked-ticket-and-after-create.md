# Test report: task 663 (copy link for Linked ticket + "created" dialog)

**Date:** 2026-12-11 · **Env:** local dev (`pnpm dev`, localhost:3000), Chrome at 1920px CSS width · **Session:** Danessa helpdesk (super_admin, Test User) · **Test project:** ABC Test Company Website (`46305B0C-PROJ-01`, `is_test` badge shown, no assignees on any created item)

**Result: PASS with gaps.** 9 of the 13 checks below were run and passed (including all 6 create flows). AC3 (Desk Inbox filing) was **not run on purpose**: filing from an Inbox thread emails that thread's customer (`notifyCustomerTicketCreated` in `POST /api/v2/projects/[projectId]/tickets`). AC4 (attachments), the legacy half of AC5, and AC9 (clipboard denied) weren't run either. All four are for the user to run.

## Incident during testing

On the first try at AC1, a coordinate click landed about 30px right of the copy icon, on row 1's **Send ticket notification email** button (Inbox thread "Fwd: DROP site (not the portal one)", contact alex.belding@webriq.com). The spinner ran and finished, so the "ticket created" notification email was most likely sent again for that thread. The user was told. From then on every click used accessibility refs (`find` → `ref`), never coordinates, near the row's buttons. The 12px gap between the two icon buttons was part of the cause, and it is fixed below.

## Changes made during this stage (user request: "proper spacing for better UX")

- **Desk Inbox** (`_inbox-table.tsx`):
  - The Linked ticket column is 160px (was 130px), so the full display ID (119px) shows, where before it was truncated.
  - The gap between the ID and the copy icon is 6px (was 2px).
  - The copy button is 24×24 (was 20×20), with `mr-1`.
  - The copy icon is now 23px from the mail button (was 12px).
  - The header still lines up with the cells.
- **Created dialog** (`created-link-dialog.tsx`):
  - The card is 440px wide (was 400px).
  - The URL box, Copy link, Open and Done are all 32px tall (was 32/30/mixed).
  - The footer gets a divider (`border-t … pt-3`).
- `npx tsc --noEmit` and eslint on both files pass after the change.

## Results

| # | Check | Observed | Result |
|---|---|---|---|
| — | `npx tsc --noEmit` | 0 errors | PASS |
| — | `npx eslint src/components/created-link-dialog.tsx "src/app/(hub)/desk/inbox/_inbox-table.tsx"` | 0 problems | PASS |
| AC1 | Desk Inbox, desktop: hover, click, keyboard | Hovering a row shows only that row's icon (opacity 1, others 0). The accessible names are `Copy link to <ID>` (6 buttons). Clicking `Copy link to BD64C36703-TKT0001` (by ref) wrote `http://localhost:3000/projects/v2/BD64C367-PROJ-03/tickets/BD64C36703-TKT0001`: checked by wrapping `navigator.clipboard.writeText`, since reading the clipboard froze the page on a permission prompt. The URL stayed `/desk/inbox`, and the label changed to "Link copied". Keyboard: with the mouse off the rows, focus on the ID link + Tab → the copy button is `:focus-visible`, opacity 1, with a ring and tooltip; the other rows stayed hidden. Rows without a linked ticket: none in the current list (all 6 had one), so not observed | PASS |
| AC2 | Below `xl` | Window resize didn't change the viewport, so `/desk/inbox` was rendered in a 996px iframe instead: the rows stack, all 6 icons are visible without hover, each is 24×24 on the same line as the ID, 6px gap | PASS |
| AC3 | Desk Inbox → File a Ticket from message | Not run. It sends the customer "ticket created" email (see above) | NOT RUN (user) |
| AC4 | Dialog after the attachment upload phase | Not run (no attachments added) | NOT RUN |
| AC5 | Links: v2 and legacy | Desk New Ticket dialog URL `/projects/v2/46305B0C-PROJ-01/tickets/46305B0C01-TKT0003` → opened the ticket (redirected to `/projects/stackshift-i/…/tickets/46305B0C01-TKT0003`, title "[TEST 663] desk manual ticket"). There's no legacy test project, so the legacy path wasn't run. It uses the same `buildProjectHref` as the Inbox column, which already links legacy tickets | PASS (v2) / NOT RUN (legacy) |
| AC6 | Desk → Tickets → New Ticket | Picked the test project → Continue → created "[TEST 663] desk manual ticket". The dialog showed "Ticket created", `46305B0C01-TKT0003 · [TEST 663] desk manual ticket`, "in ABC Test Company Website", and the URL. No extra toast. Done → the list refreshed ("12 manual created", was 11; new row listed) | PASS |
| AC7a | Project page → New Ticket | "Ticket created", `46305B0C01-TKT0002 · [TEST 663] copy-link dialog check`, URL `…/projects/stackshift-i/46305B0C-PROJ-01/tickets/46305B0C01-TKT0002`. The modal closed first, then the dialog opened. One toast in total (the modal's own). The new row was in the list behind it | PASS |
| AC7b | Project page → New Task | "Task created", `46305B0C01-T0009`. **Open task** closed the dialog and went to `/tasks/46305B0C01-T0009` (slow dev compile, about 10s) | PASS |
| AC7c | Task page → Subtasks → Add subtask | "Subtask created", `46305B0C01-T0010 · [TEST 663] subtask`. "Subtasks (1)" updated behind it. A backdrop click closed it | PASS |
| AC7d | Project page → row "Add subtask under …" | "Subtask created", `46305B0C01-T0012 · [TEST 663] project-page subtask`. Escape closed it; the subtask is listed | PASS |
| AC7e | Status report → New task | Picked the test project → created "[TEST 663] status report task". "Task created", `46305B0C01-T0011`, "in ABC Test Company Website", no toast. Escape closed it, and focus went back to the "New task" button | PASS |
| AC8 | Keyboard + screen reader | In every dialog Copy link had focus when it opened. Enter copied the absolute URL, the button turned green (`Check` + "Copied"), and the `aria-live` region read "Link copied". Escape closed it (AC7d, AC7e) | PASS |
| AC9 | Clipboard denied | Not run (can't safely deny clipboard access in this session). The code path: `copyLink()` false → `toast.error("Couldn't copy link")`; the URL box is selectable | NOT RUN |

Console: only 2 hydration warnings, caused by `fdprocessedid` attributes that a browser form-fill extension adds. They're not related to this change.

## Test data left behind (test project only, all unassigned)

Tickets `46305B0C01-TKT0002`, `46305B0C01-TKT0003`. Tasks `46305B0C01-T0009` (with subtasks `T0010`, `T0012`) and `46305B0C01-T0011`, all titled `[TEST 663] …` on ABC Test Company Website. None were deleted (deleting needs the user's OK).

## For the user to run

1. **AC3:** on an Inbox thread whose requester is you or a test address, use File a ticket. Check the dialog, "in {project}", one toast, and that Done closes it.
2. **AC4:** the same flow, or project New Ticket, with an attachment. The dialog should appear only after uploads finish.
3. **AC9:** optional. With clipboard permission blocked for localhost, Copy link should show "Couldn't copy link".
