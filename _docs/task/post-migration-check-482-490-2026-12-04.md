# Production check after migrations 182–186 (tasks 482, 486, 487, 489, 490), 2026-12-04

**Migrations:** 182–194 were confirmed live with a read-only SQL check (`_docs/plan/check-migrations-182-194.sql`).
**Account:** Danessa (Super Admin). Allen logged in; QA typed no credentials.
**Writes:** limited to the "low-risk set" Allen approved for these tasks on 2026-12-04, on ABC Test Company only. The T0005 position restore was approved separately.

| Task | Passed | Not run (why) |
|---|---|---|
| 482 saved Grid/List view | Checks 6, 7, 8, 9 (own row only), 11; URL wins. End state: saved as List. | 10 (PATCH of another user's row not approved) |
| 486 "General" task list | No "No Tasklist" on ABC or Raith; General is preselected; another list saves there; a create with no list lands in General (trigger) | 10, 11, SQL 4–8, 15–19 (operator or not approved) |
| 487 Tasks tab redesign | AC-1, progress strip, Show completed, drag handles, 360/1440 layout, AC-3, AC-6, AC-8, AC-15 (400), AC-19 | AC-11/20/22 (Playwright can't start the dnd-kit drag; Allen chose to skip); AC-12/13/16/17 and AC-7 vs SQL (not approved) |
| 489 delete thread | Deleted filter and empty view; refusals 401/400/404 | 409 (no StackShift thread id), delete/restore, Developer 403, D4 (not approved) |
| 490 unread indicator | GET /unread 200 `{count:0, supported:true}`, 401 signed out; empty states; Inbox at 360; POST /read refusals 401/400/404 | Live badge and mark-read (need a test email), Developer 403 (not approved) |

**Cleanup:**
- The test tasks T0009–T0011 were deleted.
- Saved view and density are back to List / Comfortable.
- T0005's position was restored with one approved PATCH. All 6 ABC tasks match the before-snapshot, except T0005's `updated_at`.
- Can't be undone, but harmless: task numbers 9–11 are used up, and ABC's last-activity time changed.

**Side finding (candidate task):** the New Task form leaves `tasks.milestone_id` null when the chosen list belongs to a phase. "+ Add task" sets it. The listing reads the phase from the list, so nothing displays wrong.

QA files are in `.playwright-mcp/qa482/` (git-ignored).
