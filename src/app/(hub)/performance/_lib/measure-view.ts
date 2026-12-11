// Task 526 — pure view logic for the measure pages (no React, run by measure-view.check.ts).
import { MEASURE_COPY, type MeasureCopy } from "./measure-copy";
import { fmtDay } from "./overview-view";

export type MeasureItemRow = {
  type: "task" | "deliverable" | "ticket"; id: string; display_id: string | null; title: string; project: string | null;
  committed: string | null; done: string | null; outcome: "good" | "late" | "met" | "missed"; outcome_note: string | null; exception_id: number | null; href: string | null;
  /** Task 601: counted as Met by an admin (trial override). */
  override?: { reason: string; by: string | null } | null;
  /** Task 623: SLA rows only (low|normal|high|critical); absent on older frozen snapshots. */
  severity?: string | null;
};
export type LadderStep = { count: number; points: number; current: boolean };
export type MeasureResponse = {
  key: string; weight?: number; points?: number | null; numerator?: number; denominator?: number; target?: number; nothing_due?: boolean; unavailable?: boolean; reason?: string;
  quarter?: null; computed_at?: string; ladder?: LadderStep[]; items?: MeasureItemRow[]; hidden_count?: number; page?: number; pages?: number;
  /** Task 601: the viewer may set or remove the trial override on ticket rows. */
  can_override?: boolean;
};

export const TYPE_LABEL: Record<MeasureItemRow["type"], string> = { task: "Task", deliverable: "Deliverable", ticket: "Ticket" };

export type PillTone = "good" | "bad" | "neutral";
export type Pill = { text: string; tone: PillTone; excusedBy: number | null };

/** The outcome word, never colour alone. "Excused" only for an on-time item whose committed date was moved by a change the loader treats as in force. */
export function outcomePill(measure: string, item: Pick<MeasureItemRow, "outcome" | "exception_id">): Pill {
  const good = item.outcome === "good" || item.outcome === "met";
  const p = (text: string, tone: PillTone, excusedBy: number | null = null): Pill => ({ text, tone, excusedBy });
  switch (measure) {
    case "ontime":
      if (item.outcome === "good") return item.exception_id != null ? p("Excused", "good", item.exception_id) : p("On time", "good");
      return p("Late", "bad");
    case "sla": return good ? p("Met", "good") : p("Missed", "bad");
    case "firstpass": return good ? p("Accepted", "good") : p("Not accepted", "bad");
    case "rework": return good ? p("Not reworked", "good") : p("Reworked", "bad");
    default: return good ? p("Pass", "good") : p("Fail", "bad");
  }
}

const num = (n: number) => String(Math.round(n * 10) / 10);

/** "Target is 90% of 20 = 18. We have 16, so 16 ÷ 18 gives 26.7 of 30 points." Points are the API's number; the only arithmetic is target × total. */
export function measureSentence(m: Pick<MeasureResponse, "key" | "weight" | "points" | "numerator" | "denominator" | "target" | "nothing_due">): string {
  const { key, weight, points, numerator: good, denominator: total, target } = m;
  if (weight === undefined || points == null || good === undefined || total === undefined || target === undefined) return "";
  const pts = `${points.toFixed(1)} of ${weight} points`;
  if (key === "improve") {
    return good >= target ? `Target is ${target} verified improvements a quarter. We have ${good}, so the measure earns full points: ${pts}.`
      : `Target is ${target} verified improvements a quarter. We have ${good}, so ${good} ÷ ${target} gives ${pts}.`;
  }
  if (m.nothing_due) return `Nothing was due, so the measure earns full points: ${pts}.`;
  const pct = `${Math.round(target * 1000) / 10}%`;
  const needed = target * total;
  if (key === "rework") {
    const head = `Allowed: ${pct} of ${total} = ${num(needed)}.`;
    if (good === 0) return `${head} Nothing was reworked, so the measure earns full points: ${pts}.`;
    return good <= needed ? `${head} We have ${good} reworked, which is within the limit, so the measure earns full points: ${pts}.`
      : `${head} We have ${good} reworked, so ${num(needed)} ÷ ${good} gives ${pts}.`;
  }
  const head = `Target is ${pct} of ${total} = ${num(needed)}.`;
  return good >= needed ? `${head} We have ${good}, which meets it, so the measure earns full points: ${pts}.`
    : `${head} We have ${good}, so ${good} ÷ ${num(needed)} gives ${pts}.`;
}

export const copyFor = (key: string): MeasureCopy | null => (MEASURE_COPY as Record<string, MeasureCopy>)[key] ?? null;

export const dateCell = (d: string | null) => (d ? fmtDay(d) : "—");

export function hiddenLine(n: number | undefined): string | null {
  return n && n > 0 ? `${n} more item${n === 1 ? "" : "s"} from projects you can't open ${n === 1 ? "is" : "are"} counted but not listed.` : null;
}

export const MEASURE_PAGE_KEYS = ["ontime", "sla", "firstpass", "rework", "process", "improve"] as const;
export const isMeasureKey = (k: string): k is (typeof MEASURE_PAGE_KEYS)[number] => (MEASURE_PAGE_KEYS as readonly string[]).includes(k);
