"use client";

// Task 470 — task-table chrome shared by the Tasks listing and the Task Details Subtasks tab:
// grid template, sortable column header row, and the bulk-delete bar. Moved from `_list-view.tsx`.
import { useState, type ReactNode } from "react";
import { Clock, Trash2, Users, X } from "lucide-react";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import { SortIndicator } from "@/components/list-filters/sort-indicator";
import type { SortKey, SortDir } from "@/lib/tasks/task-sort";

// checkbox · name · status · assignee · due · priority · hours · timer
export const TASK_GRID = "grid-cols-[32px_1fr_148px_156px_108px_80px_64px_48px]";

// Task 556 — the Subtasks tab sits in a narrow card (594px at a 1280 viewport), so it uses a panel set:
// Priority and Hours drop, Assignee becomes a 28px avatar. Same cell order as the full grid.
// checkbox · name · status · assignee · due · timer
export const TASK_GRID_PANEL = "grid-cols-[32px_minmax(0,1fr)_120px_28px_92px_40px]";

// Task 487 — 10.5px/700 (the guide's 9.5px is too small for a dense daily table).
const HEADER_LABEL = "flex items-center gap-1 text-[10.5px] font-bold text-[#5F6A88] uppercase tracking-[0.08em]";

// Task 589 — `label` may be an icon (Logged hours); `ariaLabel` then names the column.
function SortHeader({ label, active, dir, onClick, ariaLabel }: { label: ReactNode; active: boolean; dir: SortDir; onClick: () => void; ariaLabel?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className={cn(
        HEADER_LABEL,
        "group rounded hover:text-[#0B1533] cursor-pointer transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40",
        active && "text-[#0B1533]",
      )}
    >
      {label}
      <SortIndicator active={active} dir={dir} />
    </button>
  );
}

export function TaskTableHeader({
  sortKey, sortDir, onToggleSort, leading, className, panel = false,
}: {
  sortKey: SortKey | null; // null = no active sort (tree/position order)
  sortDir: SortDir;
  onToggleSort: (key: SortKey) => void;
  leading?: ReactNode; // first (checkbox) column — e.g. a select-all box; empty when omitted
  className?: string;
  panel?: boolean; // task 556 — the Subtasks tab's reduced column set (see TASK_GRID_PANEL)
}) {
  return (
    <div className={cn(`grid ${panel ? TASK_GRID_PANEL : TASK_GRID} items-center ${panel ? "gap-2 px-3" : "gap-3 px-4"} py-2.5 border-b border-[#EDF0F7] bg-[#FAFBFE]`, className)}>
      {leading ?? <div />}
      <SortHeader label="Task Name" active={sortKey === "title"} dir={sortDir} onClick={() => onToggleSort("title")} />
      {/* Task 589 — the header sorts A–Z; it also shows the dropdown's pipeline-order Status sort as active. */}
      <SortHeader label="Status" active={sortKey === "status" || sortKey === "status_alpha"} dir={sortDir} onClick={() => onToggleSort("status_alpha")} />
      {panel ? (
        <span className={HEADER_LABEL} title="Assignee"><Users size={11} aria-label="Assignee" /></span>
      ) : (
        <span className={HEADER_LABEL}><Users size={11} /> Assignee</span>
      )}
      <SortHeader label="Due Date" active={sortKey === "due_date"} dir={sortDir} onClick={() => onToggleSort("due_date")} />
      {!panel && <SortHeader label="Priority" active={sortKey === "priority"} dir={sortDir} onClick={() => onToggleSort("priority")} />}
      {!panel && (
        <SortHeader
          label={<Clock size={11} aria-hidden />} ariaLabel="Sort by logged hours"
          active={sortKey === "hours"} dir={sortDir} onClick={() => onToggleSort("hours")}
        />
      )}
      <div /> {/* timer spacer */}
    </div>
  );
}

// Amber selection strip + confirm dialog. Renders nothing while nothing is selected.
export function BulkDeleteBar({
  count, noun = "task", deleting, onClear, onConfirm, className,
}: {
  count: number;
  noun?: string;
  deleting: boolean;
  onClear: () => void;
  onConfirm: () => void;
  className?: string;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  return (
    <>
      {count > 0 && (
        <div className={cn("flex items-center gap-2 py-2 bg-[#FFF3D6] border-b border-[#F5DFA0] shrink-0", className)}>
          <button
            onClick={onClear}
            aria-label="Clear selection"
            className="flex items-center justify-center w-5 h-5 rounded hover:bg-[#F5DFA0] text-[#8A5A00] cursor-pointer transition-colors"
          >
            <X size={12} />
          </button>
          <span className="text-[12px] font-semibold text-[#8A5A00]">{count}</span>
          <div className="w-px h-4 bg-[#F5DFA0] mx-1" />
          <Tooltip>
            <TooltipTrigger render={
              <button
                onClick={() => setConfirmOpen(true)}
                disabled={deleting}
                aria-label="Trash"
                className="flex items-center justify-center w-6 h-6 rounded-full border border-[#C0392B]/40 bg-white text-[#C0392B] hover:bg-[#FDE8E6] cursor-pointer transition-colors disabled:opacity-45"
              >
                <Trash2 size={13} />
              </button>
            } />
            <TooltipContent side="top">Trash</TooltipContent>
          </Tooltip>
        </div>
      )}
      <ConfirmDialog
        open={confirmOpen}
        title={`Delete ${count} ${noun}${count === 1 ? "" : "s"}?`}
        body="This action is irreversible."
        confirmLabel={deleting ? "Deleting…" : "Delete"}
        confirmDisabled={deleting}
        onConfirm={() => { setConfirmOpen(false); onConfirm(); }}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
}
