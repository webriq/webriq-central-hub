import type { SlaSeverity } from "../severity";
// Task 519 — the contract every measure loader returns (519 doc "Coordination": 523, 525 and 529 plug into overview.ts with this shape).
// `unavailable` means "not measured yet" (migration or loader missing): the UI must show it differently from "nothing due".

export type MeasureItem = {
  type: "task" | "deliverable" | "ticket";
  id: string;
  display_id: string | null;
  title: string;
  /** Project name, null for rows with no project (inbox tickets). */
  project: string | null;
  /** Internal: used by the R19 visibility filter and removed from responses (see visibility.ts). */
  project_id: string | null;
  committed: string | null;
  done: string | null;
  outcome: "good" | "late" | "met" | "missed";
  outcome_note: string | null;
  /** deadline_changes.id that moved the committed date (excused on-time rows). */
  exception_id: number | null;
  href: string | null;
  /** Task 601: an admin counted this ticket as Met / on time for the trial (reason and who). Absent otherwise. */
  override?: { reason: string; by: string | null } | null;
  /** Task 623: SLA rows only, the ticket's severity (sets its deadlines). Absent on other measures and on snapshots frozen before 623. */
  severity?: SlaSeverity;
};

/** One line of the overview's needs-attention list that a loader can contribute without 524's risk levels. */
export type AttentionCandidate = {
  type: "task" | "deliverable" | "ticket";
  kind: "r8_flag" | "kickoff_unconfirmed" | "hold_without_reason";
  id: string;
  display_id: string | null;
  title: string;
  project: string | null;
  project_id: string | null;
  due: string | null;
  href: string | null;
};

export type MeasureOk = { unavailable?: false; good: number; total: number; items: MeasureItem[]; attention: AttentionCandidate[] };
export type MeasureUnavailableResult = { unavailable: true; reason: string };
export type MeasureResult = MeasureOk | MeasureUnavailableResult;

/** A scoring period in Manila dates (YYYY-MM-DD, inclusive), as 518's periodFor() returns. */
/** `kind` is set when the period comes from the scorecard (518's Period); escalation and the spot-check draw pass just the dates. */
export type MeasurePeriod = { start: string; end: string; kind?: string; key?: string };
