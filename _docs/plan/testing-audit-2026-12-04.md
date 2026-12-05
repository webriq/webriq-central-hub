# Testing column audit (2026-12-04)

Read-only audit of the 283 rows under `## Testing` in TASKS.md. Nothing was moved yet; this records the evidence for Allen's decision.

## Findings

- **Every built task is already in `main`.** The main checkout has no uncommitted `src/`/`supabase/` changes, and the only branches not merged into `origin/main` are `allen-branch` (the manager's open work), `dev1/552-wiki-wc-followups` and `dev2/551-dashboard-polish`, which are active tasks not in Testing.
- **Almost none were formally signed off.** Only 4 of 283 have a test report with a PASS (427, 486, 504, 507). Most docs never got a QA verdict, and many still say "Planned" or "Testing" although they contain implementation notes.
- **The 48 "no implementation notes" rows are old June/July docs** in an earlier format, where `Status: TESTING` meant implemented. Every file they list as created exists in `main`.
- **Age:** 260 rows are dated before 2026-11-01, and 23 are from Nov–Dec.
- **Operator steps:** 38 old rows and 20 recent rows mention an unapplied migration or an operator step. Many are stale: migrations 177 and 182–196 are applied in production (checks on 2026-12-03/04).
- **Old developer worktrees:** about 20 under `/Volumes/SSD_256/projects/worktrees/hub-dev*` (tasks 506–547) still show uncommitted files, although those tasks are merged. They're the manager's to clean up.

## Nov–Dec rows

| ID | Date | Ops note | Report | Title |
|---|---|---|---|---|
| 505 | 2026-11-26 | yes |  | Allow `.json` uploads on task/ticket comment attachments (v2, legacy, projects-o |
| 504 | 2026-11-24 | yes | PASS | (A) Rename classification "Discrete Development" → **FlowForge** across v2 proje |
| 501 | 2026-11-24 |  |  | Project Archive / Restore |
| 500 | 2026-11-23 | yes |  | Wiki `.docx` import uploads embedded images to `wiki-assets` (mammoth `convertIm |
| 492 | 2026-11-20 | yes |  | Tasks/Tickets listings time out (57014, found testing 491 |
| 490 | 2026-11-19 | yes |  | Desk Inbox |
| 489 | 2026-11-19 | yes |  | Desk Inbox |
| 487 | 2026-11-18 | yes |  | Project › Tasks tab redesign from the Figma "Modern Nested Task List" prototype |
| 488 | 2026-11-19 |  |  | MCP auth hardening (audit findings 1–3) |
| 486 | 2026-11-18 | yes | PASS | "General" task list |
| 484 | 2026-11-18 | yes |  | Project pages |
| 482 | 2026-11-18 | yes |  | Projects listing |
| 476 | 2026-11-16 | yes |  | Settings page (rev 4 |
| 473 | 2026-11-16 | yes |  | Clean classification routes and per-classification Status Report. `/projects/v2? |
| 471 | 2026-11-12 | yes |  | Posted Task/Ticket comments drop blank lines that the editor shows. Cause |
| 470 | 2026-11-12 | yes |  | Task Details → Subtasks tab rebuilt as the Tasks-listing table (no Task List gro |
| 469 | 2026-11-12 | yes |  | Task assignees can create subtasks (`canAddSubtask` permission, server 403 gate, |
| 467 | 2026-11-04 | yes | PASS | Nested subtasks |
| 468 | 2026-11-04 | yes |  | Projects "Merge to…" action |
| 466 | 2026-11-03 |  |  | `@mention` in Task + Ticket comment composers (v2 + legacy, shared Tiptap mentio |
| 465 | 2026-11-02 | yes |  | Import native Zoho documents (zwriter → `.docx`, zsheet → `.xlsx`, zslides → `.p |
| 506 | 2026-12-02 | yes |  | Client phase updates (data only, no code) |
| 507 | 2026-12-02 | yes | PASS | Projects listing shows the active phase for milestone-based projects (StackShift |

## Rows before Nov 1 that mention unapplied migrations / operator steps

| ID | Date | Title | Doc |
|---|---|---|---|
| 464 | 2026-10-28 | Import Zoho Project Documents (task 463 export) into Projects > Files | _docs/task/464-zoho-project-documents-import-files-tab.md |
| 459 | 2026-10-21 | Attachment indicator (paperclip + count) on project Task/Ticket detail headers ( | _docs/task/459-task-ticket-attachment-indicator.md |
| 457 | 2026-10-19 | StackShift attachment hardening (task 456 follow-up audit) | _docs/task/457-stackshift-attachment-hardening.md |
| 456 | 2026-10-19 | Zoho Mail inbound attachments never ingested | _docs/task/456-zoho-mail-email-attachments-ingest-and-backfill.md |
| 450 | 2026-10-08 | DARK (code shipped, inert until a site is signed off; live steps are operator ac | _docs/task/450-stackshift-desk-stepdown-after-parity-gate.md |
| 449 | 2026-10-08 | StackShift direct support | _docs/task/449-stackshift-support-parity-report-gate.md |
| 448 | 2026-10-08 | StackShift direct support | _docs/task/448-stackshift-support-read-endpoints.md |
| 447 | 2026-10-08 | StackShift direct support | _docs/task/447-stackshift-support-attachments.md |
| 446 | 2026-10-08 | StackShift direct support | _docs/task/446-stackshift-support-outbox-outbound-events.md |
| 445 | 2026-10-08 | StackShift direct support | _docs/task/445-stackshift-support-inbound-endpoints-correlation.md |
| 444 | 2026-10-08 | StackShift direct support | _docs/task/444-stackshift-support-foundation-migration-signing.md |
| 441 | 2026-10-08 | Investigate & fix ticket-ingestion delay (StackShift Desk poll: tickets land ~5  | _docs/task/441-ticket-ingestion-delay-and-incomplete-email-threads.md |
| 427 | 2026-10-05 | Expand migration | _docs/task/427-expand-migration-project-phases-deliverables.md |
| 426 | 2026-10-05 | Freeze Zoho import/sync of milestones/tasklists + unschedule `zoho-tasklists-syn | _docs/task/426-freeze-zoho-milestone-tasklist-sync.md |
| 417 | 2026-10-02 | Project activity bumps (task 416 follow-up) | _docs/task/417-project-activity-bumps-recent-sort.md |
| 418 | 2026-10-05 | Allow PowerPoint (`.ppt`/`.pptx`) uploads on the Projects Files tab and every up | _docs/task/418-allow-powerpoint-pptx-uploads.md |
| 416 | 2026-10-02 | Projects listing | _docs/task/416-projects-default-sort-recently-accessed.md |
| 411 | 2026-10-01 | Edit Own Comments on Tasks & Tickets (v2) | _docs/task/411-edit-own-comments-tasks-tickets.md |
| 407 | 2026-09-30 | Wiki draft visibility | _docs/task/407-wiki-draft-visibility.md |
| 402 | 2026-09-24 | Wiki Page History (Full Diff + Restore) and Edit Safety | _docs/task/402-wiki-page-history-diff-restore-presence-drafts.md |
| 399 | 2026-09-23 | Wiki Follow-Up | _docs/task/399-wiki-spaces-mockup-parity-reorder-version-delete.md |
| 396 | 2026-09-23 | Activate Wiki Import (.docx / .md / .pdf → new page) | _docs/task/396-activate-wiki-import.md |
| 395 | 2026-09-23 | Activate Wiki Page/Tab | _docs/task/395-activate-wiki-page-space-tree-rte.md |
| 388 | 2026-09-22 | StackShift Support Center Tickets | _docs/task/388-stackshift-desk-ticket-live-ingestion.md |
| 379 | 2026-09-21 | Ticket-Created Customer Email Notification + Password-Protected Public Ticket Vi | _docs/task/379-ticket-created-customer-email-password-view.md |
| 378 | 2026-09-18 | Deactivate User | _docs/task/378-deactivate-user-block-login-remove-memberships.md |
| 377 | 2026-09-17 | Bump `customer-assets` / `onboarding-assets` file size limit | _docs/task/377-bump-customer-onboarding-assets-size-limit-50mb.md |
| 375 | 2026-09-17 | Exclude PMs from the Orders Tab + Add a Resend-Notification Button | _docs/task/375-exclude-pms-orders-tab-resend-notification.md |
| 366 | 2026-09-15 | Department-Based Access Control for Hub Users | _docs/task/366-department-based-access-control.md |
| 364 | 2026-09-14 | Rename "Issue" → "Ticket" Everywhere (Code + Routes + UI) + Desk Inbox "File a T | _docs/task/364-rename-issues-to-tickets.md |
| 363 | 2026-09-14 | Split Desk "Tickets" into Mailbox (helpdesk email) + Tickets (assignable filed i | _docs/task/363-desk-mailbox-tickets-split.md |
| 353 | 2026-09-09 | Abstract API Email & Phone Validation | _docs/task/353-abstract-contact-validation-shared-endpoint.md |
| 348 | 2026-09-03 | General Log = Log Title, kept separate from Notes on the Add/Edit Time Log modal | _docs/task/348-general-log-title-separate-from-notes.md |
| 337 | 2026-08-31 | Notes | _docs/task/337-notes-folder-level-sharing-visibility.md |
| 296 | 2026-08-24 | Zoho Desk Tickets Export/Import + Split Migrate Page into Projects/Desk Tabs | _docs/task/296-zoho-desk-tickets-import-migrate-tabs.md |
| 293 | 2026-08-21 | Open Timer Tracking to All Roles (fixes "useTimer must be used within a TimerPro | _docs/task/293-timer-button-crash-non-developer-legacy-assignees.md |
| 221 | 2026-08-10 | Portfolio Tracker Status Report | _docs/task/221-portfolio-tracker-status-report-page.md |
| 163 | 2026-07-20 | In-App Notifications | _docs/task/163-in-app-notifications-bell-push-prerequisites.md |

## Migration check (read-only, production, 2026-12-04)

The 58 rows that mention an unapplied migration name 48 migrations (009–194). I parsed each migration file for the objects it creates (tables, views, columns, functions, policies, indexes, triggers) and checked each one in the production catalog. That's 254 checks inside `BEGIN READ ONLY … ROLLBACK`, over the session pooler `aws-1-us-east-1` (the direct `db.<ref>` host is IPv6-only).

- **All 48 migrations are applied.** Each apparent gap is explained by a later migration:
  - 114, 137 and 146: 147 renamed `tickets`→`inbox`, `issues`→`tickets` and `issues.source_ticket_id`→`tickets.source_inbox_id`. Every column exists under its new name.
  - 149: 152 replaced `wiki_pages_staff_read/write` with split policies.
  - 160: 161 dropped `project_deliverables_project_key_uq` on purpose.
  - 187: `pg_temp.rls492_swap` is a temporary helper, so its absence is expected.
- **One real gap (minor):** migration 169's `stackshift_rate_limit_window_idx` doesn't exist; the table only has its primary key. It's a performance-only index on a 1-row table. It can be re-created with `create index if not exists stackshift_rate_limit_window_idx on stackshift_rate_limit (window_start);` (operator; not done).
- 192, 193 and 194 have no detectable DDL. 192 (data rename) and 194 (bucket MIME types) were confirmed over REST by the manager on 2026-12-04.
- From earlier checks today: 177, 195 and 196 are applied.

So the "written, not applied" notes in these docs are stale.

## Outcome (Allen chose "close old ones, QA recent", 2026-12-04)

- **260 rows dated before 2026-11-01 were moved to Completed**, each marked "Shipped (in main), no formal QA — closed in the Testing audit 2026-12-04". Their 259 docs (two rows share one doc) got the same note on their Status line. None had to stay, because no named migration was unapplied. A TASKS.md backup from before the move is in the session scratchpad only.
- **The 23 Nov–Dec rows stay in Testing** for real QA in batches, newest first.

## QA progress (2026-12-05)

The 23 Nov–Dec rows were split between this session and the manager's QA session.

- **This session, batch 1: PASS, moved to Completed.** 501, 504, 505, 506 and 507 were tested on production with the Super Admin Test User. Writes were limited to ABC Test Company and every one was undone. Each doc has a QA section.
  - 501: three checks (developer 403, merged restore 409, dashboards exclude archived) were verified in code. Test data can't exercise them: RLS and `asTestRole` decide a developer's result, and dashboards hide test projects for everyone.
  - 505 finding (pre-existing): deleting a comment leaves its `attachments` row and the `project-assets/comments/<id>/…` file behind. Production has 5 such orphans; this is a follow-up task candidate.
- **Manager's QA session:** 465–469, 471, 473, 476, 482, 484 and 486 are in Completed (look-only PASS, write paths not live-tested, closed on Allen's say-so). 470 stays in Testing: A6 failed (Subtasks table squashes Task Name), and 556 is the fix.
- **Remaining for this session, batch 2:** 500, 492, 490, 489, 488 and 487. The write plan needs Allen's OK first.
