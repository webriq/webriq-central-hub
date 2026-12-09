import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";

// Shared sort cue for every sortable column header (Quick Links › Tasks, Desk › Tickets, project Tasks/Tickets
// tabs, Subtasks). Idle: a faint up/down chevron, always visible so the column reads as sortable without
// hovering (touch has no hover), brightening on hover/focus of the header (`group`). Active: a brand-blue arrow
// for the direction. Fixed 12px box, so the label never shifts when the state changes. Decorative only — the
// header button's label / aria-sort carries the meaning.
export function SortIndicator({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  const Icon = !active ? ChevronsUpDown : dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <Icon
      aria-hidden
      size={12}
      strokeWidth={active ? 2.5 : 2}
      className={cn(
        "shrink-0 transition-[color,opacity]",
        active
          ? "text-[#007BFF]"
          : "opacity-40 group-hover:opacity-90 group-focus-visible:opacity-90",
      )}
    />
  );
}
