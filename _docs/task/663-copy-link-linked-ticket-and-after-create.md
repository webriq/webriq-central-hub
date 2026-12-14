# 663: Copy link for Desk Inbox "Linked ticket" + "Created — copy link" dialog after filing a ticket or task

**Created:** 2026-12-11
**Priority:** MEDIUM
**Type:** enhancement
**Recommended Tier:** balanced
**Status:** Planned

> **Task ID check:** `gh` is not installed and CLAUDE.md forbids git commands here, so main's task IDs were not checked. 663 is the next free ID on brandon-branch (highest: 662). Check main for a 663 before committing and renumber if it's taken (see memory: task IDs collide with allen-branch).

---

## Overview

PMs and admins often need to send a new ticket or task URL to an assignee in a DM. Today they have to open the item and copy the address bar. This task adds:

1. **Desk Inbox list:** a copy-link icon next to the **Linked ticket** value. It appears on row hover or keyboard focus and copies the project ticket's full URL.
2. **"Created" dialog:** a small centered dialog that opens right after a create modal closes. It shows the new item's display ID and URL, a **Copy link** button that turns into a green check + "Copied", **Open**, and **Done**. Decision (2026-12-11, user): a small centered dialog that the user dismisses, **not** a toast.

The dialog appears after every create flow that uses the shared Projects create modals:

| Flow | Modal | Item |
|------|-------|------|
| Desk Inbox → thread message → **File a Ticket from message** | `ThreadToProjectModal` → `CreateTicketModal` | ticket |
| Desk → Tickets tab → **New Ticket** | `desk/tickets/_new-ticket-modal.tsx` → `CreateTicketModal` | ticket |
| Project page → **New Ticket** (manual) | `_project-detail.tsx` → `CreateTicketModal` | ticket |
| Project page → **New Task** | `_project-detail.tsx` → `CreateTaskModal` | task |
| Project page / task page → **Add subtask** | `_project-detail.tsx` (`subtaskParent`), `_task-subtasks.tsx` → `CreateTaskModal` | task |
| Status report → **New Task** | `_status-report/_status-report-new-task.tsx` → `CreateTaskModal` | task |

Scope decision (2026-12-11, user): include Subtasks, Desk Tickets New Ticket and Status report New Task.

## Requirements

- [ ] R1 — Desk Inbox (`_inbox-table.tsx`): when a row has a `linkedIssue`, show a copy-link icon button right after the display-ID link. It is hidden (`opacity-0`) until the row is hovered or the button has keyboard focus, and always visible below `xl` (the stacked layout, where touch has no hover). Clicking it copies the **absolute** URL (`new URL(href, origin)`), shows a check icon for 1.5s, and the tooltip says "Copied!". It does not navigate. No button when there's no linked ticket (the "—" stays).
- [ ] R2 — Reuse `CopyLinkButton` / `useCopyLink` / `copyLink` from `src/app/(hub)/projects/_shared/_copy-link-button.tsx`. Don't write a second clipboard helper. Move the module to `src/components/` only if the implementer judges that cleaner, and update every import if so. Desk importing from `projects/_shared` is already done (`_thread-to-project-modal.tsx`).
- [ ] R3 — New shared component `CreatedLinkDialog` (`src/components/created-link-dialog.tsx`, shared across Desk and Projects). Props: `kind: "task" | "ticket"`, `displayId: string | null`, `title: string`, `href: string` (relative or absolute), `contextLine?: string` (e.g. "in Acme Website"), `onClose: () => void`.
  - Layout follows `components/ui/confirm-dialog.tsx`: `fixed inset-0 z-[60] bg-[#0B1533]/40`, card `max-w-[400px] rounded-[14px] border-[#E2E7F2] bg-white shadow-[0_8px_24px_rgba(7,17,51,0.10)] p-5`.
  - Header: a green round icon (`CheckCircle2`, `bg-[#E3F5EA] text-[#177E48]`) + "Ticket created" / "Task created" (or "Subtask created" when the caller says so; this can be a `heading` override prop) + a muted line `{displayId} · {title}` (truncated) + optional `contextLine`.
  - URL row: a read-only, monospace, truncated URL box (`bg-[#F4F6FB] border-[#E2E7F2] rounded-lg text-[12px]`), selectable on click. Next to it a primary **Copy link** pill button (`bg-[#007BFF]` style, same as the existing primary pills). After copying it turns into `Check` + "Copied" in green (`text-[#177E48]` / `bg-[#E3F5EA]`) for 2s and then goes back. On copy failure: `toast.error("Couldn't copy link")`, and the URL box stays selectable so the user can copy it by hand.
  - Footer: **Open** (a `next/link` to the item, which closes the dialog) and **Done** (secondary pill, closes).
  - Keyboard/a11y: `role="dialog" aria-modal="true" aria-labelledby`. **Copy link** gets the focus when the dialog opens, so Enter copies at once. Escape and a backdrop click close it. Focus rings stay visible. The icon has an `aria-label`. A `aria-live="polite"` region announces "Link copied".
  - When `href` can't be built (no display ID), don't open the dialog. Keep the caller's old behavior (its existing toast).
- [ ] R4 — Each flow in the table above opens `CreatedLinkDialog` **after** its create modal closes. That includes the attachment-upload phase: the dialog opens when `onCreated` fires, after uploads settle or after "Done", never on top of the create modal. Each caller keeps whatever it already does to state (`addTask`, `addTicket`, `setRows`, `router.refresh`, `onCreated(projectCode)`).
- [ ] R5 — URLs, built the way the list rows build them:
  - Project page (task, ticket, subtask): `${basePath}/tasks|tickets/${display_id}`. `basePath` is already a prop of `_project-detail.tsx`.
  - `_task-subtasks.tsx`: the same `taskBasePath` its rows use (`${taskBasePath}/${t.display_id}`).
  - Status report: the `href` it already computes (`${projectsBase}/${projectCode}/tasks/${display_id}`).
  - Desk (both ticket flows): `buildItemHref(buildProjectHref({ projectDisplayId: project_id, isLegacy: !!external_project_id }), "ticket", ticket.display_id)` from `src/lib/projects/deep-links.ts`, the same as `desk/inbox/page.tsx`'s Linked ticket. Add `external_project_id` to the two modals' `ProjectLite` type. `/api/v2/projects` already selects it.
- [ ] R6 — Desk Inbox filing: the dialog replaces the "Ticket created in {project}" success toast (`contextLine` = "in {project name}"). Opening the dialog must not unmount it: today `ThreadToProjectModal` calls `onClose()` (the parent unmounts it) inside `onCreated`. Hold the created ticket in state, render the dialog instead of `CreateTicketModal`, and call the parent's `onClose` when the dialog closes. Then `router.refresh()` if the parent already does, so the Inbox/thread shows the new linked ticket. Apply the same pattern to `desk/tickets/_new-ticket-modal.tsx` (it calls `onCreated()`, which the parent uses to close and refresh).
- [ ] R7 — `CreateTicketModal` already shows a `toast.success("Ticket created")` on submit (line ~157), and `CreateTaskModal` shows a loading→success toast. Leave those as they are: they confirm the save, and the dialog confirms the link. Remove only the *duplicate* caller-level success toasts that the dialog replaces (Desk Inbox "Ticket created in …", Desk Tickets "Ticket created in …", status report "Task created in … / View"), so there aren't two "created" messages besides the modal's own.

## Out of Scope / Must-Not-Change

- No API, schema, or migration changes. `POST /api/v2/projects/[projectId]/tickets|tasks` already return the full row with `display_id`.
- Don't change `CreateTaskModal` / `CreateTicketModal` internals. The `onCreated` contract and the upload phase stay the same. All the work is in the callers plus the new dialog.
- No dialog for imports, MCP-created items, Zoho sync, or comment/checklist creation.
- Don't add a "copy link" anywhere else in the Desk Inbox row (subject/contact cells stay plain links).
- Keep the Linked ticket link's existing look and the grid column widths (`GRID_COLS`). The icon must fit in the 130px column: the link truncates, the icon is `shrink-0`.
- Styling per CLAUDE.md: Tailwind only, `cn()`, lucide icons, no emoji, no `dark:` tokens. Hub pages have no `isDark` prop here.
- Don't touch `src/app/_hub_(OLD)` or `projects-old`.

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `src/components/created-link-dialog.tsx` | Create | Shared "created — copy link" dialog (R3) |
| `src/app/(hub)/desk/inbox/_inbox-table.tsx` | Modify | Hover copy-link next to Linked ticket (R1); add `group/row` to the row container |
| `src/app/(hub)/desk/inbox/[inboxId]/_thread-to-project-modal.tsx` | Modify | Dialog after filing; `external_project_id` on `ProjectLite`; defer `onClose` (R5, R6) |
| `src/app/(hub)/desk/tickets/_new-ticket-modal.tsx` | Modify | Same as above for Desk New Ticket |
| `src/app/(hub)/projects/_shared/_project-detail.tsx` | Modify | Dialog after New Task, New Ticket, Add subtask |
| `src/app/(hub)/projects/_shared/_task-subtasks.tsx` | Modify | Dialog after Add subtask on the task page |
| `src/app/(hub)/projects/_status-report/_status-report-new-task.tsx` | Modify | Dialog replaces the "Task created / View" toast |
| `src/app/(hub)/projects/_shared/_copy-link-button.tsx` | Maybe modify | Only if `useCopyLink` needs a configurable reset delay. Otherwise reuse as is |

## Code Context

### `src/app/(hub)/projects/_shared/_copy-link-button.tsx` (reuse)

```tsx
export async function copyLink(url?: string): Promise<boolean>   // resolves relative → absolute, false on denial
export function useCopyLink(url?: string)  // { copied, copy } — copied resets after 1500ms
export function CopyLinkButton({ className, size = 18, url })  // Link2 ↔ Check + tooltip "Copy link"/"Copied!"
```

The existing hover-reveal pattern to copy, from `_ticket-list-view.tsx:325`:

```tsx
<CopyLinkButton url={getHref(ticket)} size={13}
  className="opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 p-1 rounded text-[#94A0BE] hover:text-[#007BFF] hover:bg-[#EDF0F7] transition-colors shrink-0 cursor-pointer" />
```

### `src/app/(hub)/desk/inbox/_inbox-table.tsx`

Row container (~line 84) has no `group` yet: `className={\`flex flex-wrap ... hover:bg-[#F0F7FF] transition-colors\`}`. Add `group/row`. Linked ticket cell (~line 164):

```tsx
<div className="flex min-w-0 items-baseline gap-1.5 max-xl:order-6 max-md:min-h-11 max-md:items-center">
  <span className={STACKED_LABEL}>Linked ticket</span>
  {t.linkedIssue ? (
    <Link href={t.linkedIssue.href} className="block text-[11px] font-mono text-[#007BFF] ... truncate">
      {t.linkedIssue.issueDisplayId}
    </Link>
  ) : (<span ...>—</span>)}
</div>
```

`items-baseline` won't center an icon button well. Use `items-center` for that cell, or wrap link + button in an inline `flex items-center gap-1`. Make the button visible below xl: `xl:opacity-0 xl:group-hover/row:opacity-100 focus-visible:opacity-100`. Give it the `aria-label` "Copy link to {displayId}" by passing a label through, or let `CopyLinkButton` keep its generic label. `linkedIssue.href` is relative (`/projects/v2/PRJ-…/tickets/TCK-…`), and `copyLink` resolves it.

### `src/app/(hub)/desk/inbox/[inboxId]/_thread-to-project-modal.tsx`

```tsx
type ProjectLite = { id: string; project_id: string; name: string };   // add external_project_id: string | null
...
onCreated={() => {
  toast.success(`Ticket created in ${selectedProjectName}`);
  onClose();                       // ← unmounts this component; must move to the dialog's onClose
}}
```

`CreateTicketModal`'s `onCreated: (i: Ticket) => void` gives the created row (`id`, `display_id`, `title`). The parent is `_thread-message-actions.tsx:39`. Check whether it refreshes the router on close. If it doesn't, the Linked ticket column on the list is still server-rendered on the next visit (no change needed).

### `src/app/(hub)/projects/_shared/_project-detail.tsx` (~lines 614–662)

```tsx
onCreated={(t) => { addTask(t); setCreateDefaults(null); }}           // New Task
onCreated={(t) => { ...setTasks...; setExpandRequest(...); setSubtaskParent(null); }}  // subtask
onCreated={(i) => { addTicket(i); setCreateTicketOpen(false); }}      // New Ticket
```

Add `const [created, setCreated] = useState<{ kind; displayId; title; href } | null>(null)`, set it in each `onCreated`, and render `<CreatedLinkDialog …/>` once. `basePath` is a prop: rows use `${basePath}/tasks/${task.display_id}`.

### `src/app/(hub)/projects/_status-report/_status-report-new-task.tsx` (~line 108)

```tsx
onCreated={(t) => {
  const href = t.display_id ? `${projectsBase}/${projectCode}/tasks/${t.display_id}` : `${projectsBase}/${projectCode}/tasks`;
  toast.success(`Task created in ${target.projectName}`, { action: { label: "View", onClick: () => router.push(href) } });
  onCreated(projectCode);
}}
```

This modal returns `CreateTaskModal` while `bundle && target`. As in R6, keep the component mounted and show the dialog. Call the parent `onCreated(projectCode)` right away (it refreshes the report) or when the dialog closes. Pick one that doesn't unmount this component: read the parent first. With no `display_id`, keep the old toast.

### `src/lib/projects/deep-links.ts`

```ts
buildProjectHref({ projectDisplayId, isLegacy }) → "/projects/{legacy|v2}/{id}" | null
buildItemHref(projectHref, "ticket", displayId) → ".../tickets/{displayId}" | null
```

### `src/components/ui/confirm-dialog.tsx`: visual reference for the dialog shell (overlay `z-[60]`, card, round tone icon, pill buttons).

## Implementation Steps

1. Build `CreatedLinkDialog` (R3), using `copyLink()` for the clipboard write and keeping its own `copied` state (2s reset, cleared on unmount). Escape listener, initial focus on Copy link, `aria-live` region.
2. Desk Inbox list: add `group/row` to the row and the `CopyLinkButton` after the Linked ticket link (R1).
3. `_thread-to-project-modal.tsx`: extend `ProjectLite`, keep `created` state, render the dialog after creation, close via the parent `onClose`, and drop the duplicate toast (R5–R7).
4. `desk/tickets/_new-ticket-modal.tsx`: same pattern. Call the parent `onCreated()` (refresh) when the dialog closes, or earlier if that doesn't unmount the dialog.
5. `_project-detail.tsx`: one `created` state for New Task / Add subtask / New Ticket, and the dialog.
6. `_task-subtasks.tsx`: dialog after a subtask is created (href from `taskBasePath`).
7. `_status-report-new-task.tsx`: dialog replaces the toast + View action.
8. `npx tsc --noEmit`, then browser acceptance.

## Acceptance Criteria

- [ ] AC1 — Desk Inbox, desktop width: hovering a row that has a linked ticket shows a link icon beside the display ID. Clicking it copies the full `https://…/projects/…/tickets/TCK-…` URL, the icon becomes a check for about 1.5s, the tooltip says "Copied!", and the page doesn't navigate. Tabbing to it also shows it. Rows with "—" have no icon.
- [ ] AC2 — Desk Inbox below `xl` (stacked rows): the icon is visible without hover and fits beside the ID. The 130px column doesn't overflow at `xl`.
- [ ] AC3 — Desk Inbox → open a thread → File a Ticket from message → pick a project → create. The ticket modal closes and the "Ticket created" dialog shows `TCK-… · {title}`, "in {project}", and the URL. Copy link turns into a green "Copied" check, and the clipboard holds the absolute URL. Open goes to the ticket. Done/Escape/backdrop close it. Only one "created" toast appears (the modal's own).
- [ ] AC4 — Same with attachments: the dialog appears only after the upload phase finishes or Done is clicked, never over the create modal.
- [ ] AC5 — The dialog's URL opens the right page for a **legacy** project (`/projects/legacy/…`) and for a Hub-native one (`/projects/v2/…`).
- [ ] AC6 — Desk → Tickets → New Ticket: the same dialog, and the Tickets list still refreshes.
- [ ] AC7 — Project page New Ticket, New Task, Add subtask (project page and task page), and Status report New Task each show the dialog with the right kind ("Ticket created" / "Task created") and a working URL. Lists still update the way they did before.
- [ ] AC8 — Keyboard: when the dialog opens, Copy link has focus, Enter copies, Tab reaches Open and Done, and Escape closes. A screen reader hears "Link copied".
- [ ] AC9 — Clipboard denied (e.g. an insecure context): an error toast appears, and the URL box can still be selected and copied by hand.
- [ ] AC10 — `npx tsc --noEmit` passes.

## Verification

```bash
npx tsc --noEmit
```

Browser acceptance (`pnpm dev`, as an admin and as a PM): AC1–AC9 on `/desk/inbox`, `/desk/inbox/[id]`, `/desk/tickets`, a v2 project page and a legacy project page (Tasks + Tickets tabs), a task detail page (subtasks), and the status report. To check clipboard contents, paste into the browser address bar, or run `navigator.clipboard.readText()` from the console. File test items on a **test project** (`is_test`) so real customers get no "ticket created" emails or notifications.

## Compatibility Touchpoints

- No packaging, API, MCP or migration impact. No `_docs/mcp-tools.md` change.
- `src/components/created-link-dialog.tsx` is a new shared component (used by Desk and Projects), so it goes in `src/components/` per the page-scoped UI rule.
- Other teams' create flows that later reuse `CreateTaskModal`/`CreateTicketModal` won't get the dialog automatically. That's by design: it's opt-in per caller.

## Implementation Notes

### What Changed
- New shared `CreatedLinkDialog` (`src/components/created-link-dialog.tsx`): a centered card that looks like `ConfirmDialog`. It has a green check icon, "{Ticket|Task|Subtask} created", `ID · title`, an optional "in {project}" line, a read-only URL box showing the absolute URL (selects on focus), **Copy link** (has focus when the dialog opens, then shows a green Check + "Copied" for 2s, with an `aria-live` "Link copied"), **Open {kind}**, and **Done**. Escape and a backdrop click close it. It uses `copyLink()` from `_copy-link-button.tsx` and shows `toast.error("Couldn't copy link")` on failure.
- Desk Inbox list: the row gets `group/row`. The Linked ticket ID is followed by a `CopyLinkButton` (12px) that's hidden until row hover/focus at `xl` and always visible when rows stack. The button gets a bigger hit area below `md`.
- `CopyLinkButton` gained an optional `label` prop (default "Copy link"), so the Inbox button reads "Copy link to TCK-…". Existing callers are unchanged.
- Desk "File a Ticket from message" and Desk Tickets "New Ticket": `ProjectLite` now has `external_project_id`. The href comes from `buildProjectHref`/`buildItemHref`, the same as the Inbox Linked ticket column. After creation, the gate renders the dialog instead of the ticket modal. Closing the dialog calls the parent's `onClose` (Inbox) or `onCreated` (Desk Tickets: closes + `router.refresh()`). The "Ticket created in …" toast is kept only for the fallback with no href.
- Project page: one `createdLink` state is set by New Task, Add subtask ("Subtask created") and New Ticket, with href `${basePath}/tasks|tickets/${display_id}`.
- Task page subtasks (`_task-subtasks.tsx`): the dialog opens after Add subtask, with href `${taskBasePath}/${display_id}`.
- Status report New Task: the launcher calls `onCreated(code)` at once (refresh only), then shows the dialog and closes through `onClose` (which restores focus). The parent's `onCreated` no longer closes the launcher. The "Task created / View" toast is kept only when there's no `display_id`.

### Files Changed
- `src/components/created-link-dialog.tsx`: new shared dialog
- `src/app/(hub)/desk/inbox/_inbox-table.tsx`: hover copy link on Linked ticket
- `src/app/(hub)/projects/_shared/_copy-link-button.tsx`: optional `label` prop
- `src/app/(hub)/desk/inbox/[inboxId]/_thread-to-project-modal.tsx`: dialog after filing
- `src/app/(hub)/desk/tickets/_new-ticket-modal.tsx`: dialog after New Ticket
- `src/app/(hub)/projects/_shared/_project-detail.tsx`: dialog after New Task / Add subtask / New Ticket
- `src/app/(hub)/projects/_shared/_task-subtasks.tsx`: dialog after Add subtask on the task page
- `src/app/(hub)/projects/_status-report/_status-report-new-task.tsx`: dialog replaces the toast
- `src/app/(hub)/projects/_status-report/_status-report-tasks-context.tsx`: `onCreated` only refreshes; the launcher closes itself

### Deviations From Plan
- `_status-report-tasks-context.tsx` wasn't listed in Proposed File Changes. It had to change because its `onCreated` unmounted the launcher (R4/R6 require keeping it mounted for the dialog).
- `_copy-link-button.tsx` got a `label` prop (for the accessible name), not a configurable reset delay.
- The dialog sets the URL box's value through a ref after mount instead of with `setState` in an effect (the `react-hooks/set-state-in-effect` lint rule). It shows the relative href for the first frame.
- Desk Inbox thread filing doesn't add a `router.refresh()`. The parent never refreshed before, and the Inbox list is server-rendered on the next visit (as the plan expected).

### Verification Run
- `npx tsc --noEmit`: PASS
- `npx eslint` on the 9 changed files: PASS (after the ref fix)
- Browser acceptance AC1–AC9: SKIPPED (left for the test stage)

## Quality Gate Notes

### Result
PASS (after one fix made during the gate)

### Standards Review
- **Fixed during gate:** the Desk Inbox copy icon used `focus-visible:opacity-100` alongside `xl:opacity-0`. In Tailwind v4 the breakpoint utility comes later in the CSS, so at `xl` a keyboard-focused button stayed invisible (it would have failed AC1). It's now `xl:focus-visible:opacity-100`, scoped like `xl:group-hover/row:opacity-100`. `npx tsc --noEmit` passes again.
- No dead code, `any`, debug logging or secrets. Tailwind classes only, lucide icons, `cn()` with static class pairs, `window` read only in an effect.
- `CreatedLinkDialog` keeps `onClose` in a ref, so callers' inline arrows don't re-run the focus/Escape effect. The copied-reset timer is cleared on unmount.
- `ticketHref()` and the `onCreated` branch are duplicated between the two Desk gates. That's acceptable: those files are deliberately separate copies (task 383's comment), and the shared parts (`buildItemHref`, the dialog) are already extracted.
- Every caller opens the dialog only when `display_id` exists, and otherwise falls back to its old toast/close behavior (R3).

### Deviations
- Minor: `_status-report-tasks-context.tsx` changed (not in Proposed File Changes) so the launcher stays mounted for the dialog. The report refresh still happens at once.
- Minor: Desk Tickets list refresh moves to when the dialog is dismissed.
- Minor: the URL box shows the relative href for one frame, then the absolute URL (set through a ref because of the lint rule).
- Minor (non-blocking, matches `ConfirmDialog`): the dialog has no Tab focus trap, and focus isn't restored to the trigger on close, except in the status report, which restores focus itself. AC8 (Tab reaches Open/Done, Escape closes) is still met. A trap can come later if testing shows focus escaping to the page behind.

### Required Fixes
- None

### Test-stage change (2026-12-11, user: "proper spacing for better UX")
- `_inbox-table.tsx`: the Linked ticket column is 130 → 160px in `GRID_COLS`, so the full ID shows. This overrides the "keep `GRID_COLS`" boundary at the user's request; the extra width comes out of the 1fr Subject column. The ID-to-icon gap is `gap-1.5`, the button is `p-1.5` (24×24) with `mr-1`, so the copy icon is 23px from the mail button (was 12px, which caused a misclick on the mail button during testing).
- `created-link-dialog.tsx`: the card is `max-w-[440px]`, the URL box and all buttons are `h-8`, and the footer has `border-t border-[#EDF0F7] pt-3`.
- The report is in `_docs/testing/663-copy-link-linked-ticket-and-after-create.md`.
