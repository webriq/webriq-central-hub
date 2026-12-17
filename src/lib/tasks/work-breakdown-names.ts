// Task 430 PR A — the alias layer for the work-breakdown rename. Inputs (MCP tools, ops-chat, v2 routes) accept the old names
// `milestone_id` / `tasklist_id` AND the new ones `phase_id` / `deliverable_id`; outputs carry both. Everything the Hub stores uses the NEW
// tasks columns (phase_id / deliverable_id; the old columns are dropped by migration 249), so the old names exist only here, at the API edge.
// Pure and client-safe. Remove the old names here only when external clients (MCP, API) no longer send or read them (see the 430 task doc).

type Bag = Record<string, unknown> | null | undefined;

export type AliasRead = {
  /** True when either name was given (and not `undefined`). */
  has: boolean;
  /** The id to write: a string, or null = clear (null, "" and non-string values all clear, as before). Only meaningful when `has`. */
  value: string | null;
  /** The winning value exactly as sent (for routes that validate the raw shape themselves, e.g. move: "" is a 400 there). */
  raw: unknown;
  /** True when both names were given with different values (the new name won). */
  conflict: boolean;
};

const given = (bag: Bag, key: string): boolean => !!bag && typeof bag === "object" && key in bag && (bag as Record<string, unknown>)[key] !== undefined;
const asId = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

function readAlias(bag: Bag, newKey: string, oldKey: string): AliasRead {
  const hasNew = given(bag, newKey);
  const hasOld = given(bag, oldKey);
  if (!hasNew && !hasOld) return { has: false, value: null, raw: undefined, conflict: false };
  const n = hasNew ? asId((bag as Record<string, unknown>)[newKey]) : null;
  const o = hasOld ? asId((bag as Record<string, unknown>)[oldKey]) : null;
  const b = bag as Record<string, unknown>;
  return { has: true, value: hasNew ? n : o, raw: hasNew ? b[newKey] : b[oldKey], conflict: hasNew && hasOld && n !== o };
}

/** The phase a task belongs to: `phase_id` (wins) or `milestone_id`. */
export const readPhaseId = (bag: Bag): AliasRead => readAlias(bag, "phase_id", "milestone_id");
/** The deliverable (list) a task belongs to: `deliverable_id` (wins) or `tasklist_id`. */
export const readDeliverableId = (bag: Bag): AliasRead => readAlias(bag, "deliverable_id", "tasklist_id");

type Row = Record<string, unknown>;

/** Gives a task row both name pairs: adds whichever of `phase_id`/`milestone_id` and `deliverable_id`/`tasklist_id` is missing from the one it has (only for keys the row has, so partial selects stay partial; an existing value is never overwritten). */
export function withTaskAliases<T extends Row>(row: T): T & { phase_id?: unknown; deliverable_id?: unknown; milestone_id?: unknown; tasklist_id?: unknown };
export function withTaskAliases<T extends Row>(rows: T[]): (T & { phase_id?: unknown; deliverable_id?: unknown; milestone_id?: unknown; tasklist_id?: unknown })[];
export function withTaskAliases(input: Row | Row[]): unknown {
  if (Array.isArray(input)) return input.map((r) => withTaskAliases(r));
  if (!input || typeof input !== "object") return input;
  const out: Row = { ...input };
  // Once migration 248 is applied the rows carry real phase_id / deliverable_id columns: a value the row already has is kept, not overwritten.
  if ("milestone_id" in input && !("phase_id" in input)) out.phase_id = input.milestone_id;
  if ("tasklist_id" in input && !("deliverable_id" in input)) out.deliverable_id = input.tasklist_id;
  // Task 430 C1: code now selects only the new columns, so the old names are emitted from them (stale tabs, MCP clients) — and still after 249 drops the old columns.
  if ("phase_id" in input && !("milestone_id" in input)) out.milestone_id = input.phase_id;
  if ("deliverable_id" in input && !("tasklist_id" in input)) out.tasklist_id = input.deliverable_id;
  return out;
}

/** Adds `phase_id` next to a deliverable (tasklists view) row's `milestone_id`. */
export function withDeliverableAliases<T extends Row>(row: T): T & { phase_id?: unknown; milestone_id?: unknown };
export function withDeliverableAliases<T extends Row>(rows: T[]): (T & { phase_id?: unknown; milestone_id?: unknown })[];
export function withDeliverableAliases(input: Row | Row[]): unknown {
  if (Array.isArray(input)) return input.map((r) => withDeliverableAliases(r));
  if (!input || typeof input !== "object") return input;
  const out: Row = { ...input };
  if ("milestone_id" in input && !("phase_id" in input)) out.phase_id = input.milestone_id;
  return out;
}
