"use client";

import type { ReactNode } from "react";
import { footerKind, isLate, manilaToday, shiftLabel } from "@/lib/scorecard/date-change-gate";
import type { DateChangeValue } from "@/lib/scorecard/date-change-client";
import type { DateChangeReason } from "@/lib/scorecard/deadline";
import { ReasonDialog, type ReasonOption } from "./reason-dialog";

// Task 514 (D5) — the "Why is the due date moving?" dialog, shared by DueDateInput and by forms that save the date together
// with other fields (the milestone edit row).

const OPTIONS: ReasonOption<DateChangeReason>[] = [
  {
    value: "client_delay",
    label: "Client delay",
    description: "Waiting on the client: content, access, approval or feedback.",
    noteRequired: true,
    group: "Can be excused if logged before the deadline",
  },
  {
    value: "scope_change",
    label: "Scope change",
    description: "The client asked for something that wasn't in the agreed scope.",
    noteRequired: true,
    group: "Can be excused if logged before the deadline",
  },
  {
    value: "internal",
    label: "Our side",
    description: "We under-estimated, were blocked internally, or re-planned.",
    noteRequired: false,
    group: "Tracked, not excused",
  },
];

export function fmtDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const sameYear = d.getUTCFullYear() === new Date().getUTCFullYear();
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}


export function DateChangeDialog({
  open,
  label,
  title = "Why is the due date moving?",
  detail,
  from,
  to,
  committed,
  ownsProject,
  isDark = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  label: string;
  /** Dialog heading; the kickoff and schedule callers say what is moving. */
  title?: string;
  /** Extra line under the dates, e.g. what else moves with it. */
  detail?: ReactNode;
  from: string | null;
  to: string | null;
  committed: string | null;
  ownsProject: boolean;
  isDark?: boolean;
  /** Returns an error message to show in the dialog, or null when saved. */
  onConfirm: (dc: DateChangeValue) => Promise<string | null>;
  onClose: () => void;
}) {
  const fmt = fmtDate;
  const late = isLate(manilaToday(), committed);
  return (
    <ReasonDialog<DateChangeReason>
      open={open}
      isDark={isDark}
      title={title}
      subject={
        <>
          <span className="block truncate">{label}</span>
          <span className="block font-mono text-[12px]">
            {from ? fmt(from) : "no date"} → {to ? fmt(to) : "no due date"}
            {from && to ? ` (${shiftLabel(from, to)})` : ""}
          </span>
          {detail && <span className="mt-0.5 block text-[12px]">{detail}</span>}
        </>
      }
      options={OPTIONS}
      noteLabel={(r) => (r === "internal" ? "What happened? (optional)" : "What happened? (required)")}
      notePlaceholder="e.g. Brand assets arrived 6 days late (email Jan 22)"
      noteMin={10}
      warning={
        late && committed ? (
          <>
            The deadline ({fmt(committed)}) has passed. This change is recorded, but it can&apos;t excuse the delay: on-time is still
            judged against {fmt(committed)}.
          </>
        ) : undefined
      }
      footerNote={(r) => {
        const k = footerKind(r, late);
        if (k === "review")
          return (
            <>
              A PM who doesn&apos;t own this project, or an admin, will review it on the Exceptions page.
              {ownsProject ? " You can't approve changes on your own project." : ""}
            </>
          );
        if (k === "logged") return "No review needed. It's logged as not excused.";
        return null;
      }}
      confirmLabel={(r) => (footerKind(r, late) === "review" ? "Submit for approval" : "Record change")}
      onConfirm={({ reason, note }) => onConfirm({ reason, note })}
      onClose={onClose}
    />
  );
}
