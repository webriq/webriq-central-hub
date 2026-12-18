// Task 638 — the SLA days per severity as an append-only history (migration 257, table sla_policy_versions). Pure: no server imports, run by
// _docs/task/638-sla-versions.check.ts and imported by the Settings screen.
//
// A ticket uses the latest version of its CURRENT severity whose effective_from is at or before the ticket's created_at. So a change applies only to tickets
// created after it; a ticket created at the exact instant of a change gets the new days; two changes on one day are two rows (the database never gives two
// the same instant) and the later one wins for tickets created after it.
import { slaCalendarDays, type SlaUnit } from "./sla-deadline";
import { SLA_SEVERITIES, type SlaSeverity } from "./severity";

export const DAYS_MAX = 60;
/** The fixed order of the screen, and of the inserts (two multi-severity saves then take their locks in the same order and cannot deadlock). */
export const SLA_SEVERITY_ORDER: readonly SlaSeverity[] = ["critical", "high", "normal", "low"];
export const SLA_SEVERITY_LABEL: Record<SlaSeverity, string> = { critical: "Critical", high: "High", normal: "Normal", low: "Low" };

export type SlaDays = { reply: number; close: number };
export type SlaLimits = Record<SlaSeverity, SlaDays>;
export type SlaVersion = {
  id: number;
  severity: SlaSeverity;
  reply_days: number;
  close_days: number;
  effective_from: string;
  set_by: string | null;
  set_at: string;
  based_on: number | null;
};

/** The days of an sla_policies row, by the calendar-day rule (business_days keep their number, minute units are the same day). */
export function policyDays(p: { response_value: number; response_unit: SlaUnit; resolution_value: number; resolution_unit: SlaUnit }): SlaDays {
  return { reply: slaCalendarDays(p.response_value, p.response_unit), close: slaCalendarDays(p.resolution_value, p.resolution_unit) };
}

/** An ISO timestamp as microseconds since the epoch. Postgres keeps microseconds, Date.parse only milliseconds: a change and a ticket created inside the same
 *  millisecond must still order correctly. NaN when the text is not a timestamp. */
export function toMicros(iso: string): number {
  const m = /\.(\d+)/.exec(iso);
  const whole = Date.parse(m ? iso.replace(m[0], "") : iso);
  const frac = m ? Number(m[1].slice(0, 6).padEnd(6, "0")) : 0;
  return whole * 1000 + frac;
}

/** The version in force for a ticket: the severity's latest row with effective_from <= createdAt. null when there is none (never after the seed). */
export function pickVersion(versions: readonly SlaVersion[], severity: SlaSeverity, createdAt: string): SlaVersion | null {
  const created = toMicros(createdAt);
  let best: SlaVersion | null = null;
  let bestFrom = -Infinity;
  for (const v of versions) {
    if (v.severity !== severity) continue;
    const from = toMicros(v.effective_from);
    if (!(from <= created)) continue;
    if (best === null || from > bestFrom || (from === bestFrom && v.id > best.id)) { best = v; bestFrom = from; }
  }
  return best;
}

/** The newest version of a severity (what Settings shows and a save is based on). */
export function latestVersion(versions: readonly SlaVersion[], severity: SlaSeverity): SlaVersion | null {
  let best: SlaVersion | null = null;
  let bestFrom = -Infinity;
  for (const v of versions) {
    if (v.severity !== severity) continue;
    const from = toMicros(v.effective_from);
    if (best === null || from > bestFrom || (from === bestFrom && v.id > best.id)) { best = v; bestFrom = from; }
  }
  return best;
}

/** The current days of every severity, or null when a severity has no version. */
export function currentLimits(versions: readonly SlaVersion[]): SlaLimits | null {
  const out = {} as SlaLimits;
  for (const s of SLA_SEVERITIES) {
    const v = latestVersion(versions, s);
    if (!v) return null;
    out[s] = { reply: v.reply_days, close: v.close_days };
  }
  return out;
}

export const daysText = (n: number): string => (n === 0 ? "same day" : `${n} day${n === 1 ? "" : "s"}`);

// ── The save ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type SaveRow = { severity: SlaSeverity; reply_days: number; close_days: number; based_on: number };
export type SaveCheck = { ok: true; rows: SaveRow[] } | { ok: false; error: string; status: 400 | 409 };

const isDays = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= DAYS_MAX;

/** Whether two values of a severity differ (the screen's Save stays disabled until one does). */
export const differs = (a: SlaDays, b: SlaDays): boolean => a.reply !== b.reply || a.close !== b.close;

/** What is wrong with ONE typed box, or null. Whole numbers 0-60, nothing else: the screen never trims or cuts what was typed, so what is sent is what was typed. */
export function fieldProblem(typed: string): string | null {
  const t = typed.trim();
  if (!/^\d{1,2}$/.test(t) || Number(t) > DAYS_MAX) return `Use a whole number from 0 to ${DAYS_MAX}.`;
  return null;
}
export const PAIR_PROBLEM = "Closed within can't be fewer days than the first reply.";

/** The problems of a severity's two boxes: one message per box that is wrong on its own; when both are fine but close < reply, both boxes carry the pair message. */
export function boxProblems(reply: string, close: string): { reply: string | null; close: string | null } {
  const r = fieldProblem(reply), c = fieldProblem(close);
  if (r || c) return { reply: r, close: c };
  if (Number(close.trim()) < Number(reply.trim())) return { reply: PAIR_PROBLEM, close: PAIR_PROBLEM };
  return { reply: null, close: null };
}

/** The first problem with typed values, in words for the screen; null when they can be saved. */
export function daysProblem(reply: string, close: string): string | null {
  const p = boxProblems(reply, close);
  if (p.reply && p.reply !== PAIR_PROBLEM) return `First reply: ${p.reply[0].toLowerCase()}${p.reply.slice(1)}`;
  if (p.close && p.close !== PAIR_PROBLEM) return `Closed: ${p.close[0].toLowerCase()}${p.close.slice(1)}`;
  return p.reply ?? p.close;
}

/**
 * The body of POST /api/v2/settings/sla-deadlines: { changes: [{ severity, reply_days, close_days, based_on }] }, strictly typed (no coercion).
 * `current` is the latest version per severity. Entries equal to the current days are dropped (nothing to store); none left = 400.
 * A `based_on` that is not the latest id is a 409 (someone saved first); the database checks it again under a lock. Rows come back in SLA_SEVERITY_ORDER.
 */
export function checkSave(body: unknown, current: Partial<Record<SlaSeverity, SlaVersion>>): SaveCheck {
  const list = (body as { changes?: unknown } | null)?.changes;
  if (!Array.isArray(list) || list.length < 1 || list.length > SLA_SEVERITIES.length) return { ok: false, error: "Send between 1 and 4 changes.", status: 400 };
  const seen = new Set<string>();
  const rows: SaveRow[] = [];
  for (const raw of list) {
    const c = raw as Record<string, unknown> | null;
    if (!c || typeof c !== "object" || Array.isArray(c)) return { ok: false, error: "Each change must be an object.", status: 400 };
    const severity = c.severity;
    if (typeof severity !== "string" || !(SLA_SEVERITIES as readonly string[]).includes(severity)) return { ok: false, error: "Unknown severity.", status: 400 };
    const sev = severity as SlaSeverity;
    if (seen.has(sev)) return { ok: false, error: `${SLA_SEVERITY_LABEL[sev]} appears twice.`, status: 400 };
    seen.add(sev);
    if (!isDays(c.reply_days) || !isDays(c.close_days)) return { ok: false, error: `${SLA_SEVERITY_LABEL[sev]}: days must be whole numbers from 0 to ${DAYS_MAX}.`, status: 400 };
    if (c.close_days < c.reply_days) return { ok: false, error: `${SLA_SEVERITY_LABEL[sev]}: closed within can't be fewer days than the first reply.`, status: 400 };
    if (typeof c.based_on !== "number" || !Number.isInteger(c.based_on)) return { ok: false, error: "Missing the version this change is based on.", status: 400 };
    const cur = current[sev];
    if (!cur) return { ok: false, error: `${SLA_SEVERITY_LABEL[sev]} has no starting values yet.`, status: 400 };
    if (c.based_on !== cur.id) return { ok: false, error: `${SLA_SEVERITY_LABEL[sev]} was changed by someone else. Reload and try again.`, status: 409 };
    if (cur.reply_days === c.reply_days && cur.close_days === c.close_days) continue;
    rows.push({ severity: sev, reply_days: c.reply_days, close_days: c.close_days, based_on: cur.id });
  }
  if (rows.length === 0) return { ok: false, error: "Nothing changed.", status: 400 };
  rows.sort((a, b) => SLA_SEVERITY_ORDER.indexOf(a.severity) - SLA_SEVERITY_ORDER.indexOf(b.severity));
  return { ok: true, rows };
}

/** The word next to a days box: "same day" for 0, "day" for 1, "days" for anything else (including empty or half-typed text). */
export function dayWord(typed: string): string {
  const t = typed.trim();
  if (!/^\d{1,2}$/.test(t)) return "days";
  const n = Number(t);
  return n === 0 ? "same day" : n === 1 ? "day" : "days";
}

export const STALE_MESSAGE = "Someone else changed these deadlines. The latest values are shown; check them and make your change again.";
export type SaveOutcome = { message: string; reset: boolean };
/** What the screen does with a refused save. A 409 that is not "not_migrated" means someone saved first: the form reloads with the latest values (so what was typed is
 *  replaced) and the message must outlive that reset. Every other error keeps what was typed (reset false). */
export function saveOutcome(status: number, error: string | undefined): SaveOutcome {
  if (error === "not_migrated") return { message: "Needs migration 257 (SLA deadlines).", reset: false };
  if (status === 409) return { message: STALE_MESSAGE, reset: true };
  return { message: error ?? `HTTP ${status}`, reset: false };
}

// ── The history ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type HistoryLine = { id: number; severity: SlaSeverity; at: string; by: string; reply: string; close: string; starting: boolean };

/** Newest first. `names` maps a profile id to a display name; a set_by that has no profile (deleted) reads "Former user", the seed rows "Starting values".
 *  Each line shows old → new for both limits; the seed has no old value. */
export function historyLines(versions: readonly SlaVersion[], names: ReadonlyMap<string, string>): HistoryLine[] {
  const lines: HistoryLine[] = [];
  for (const s of SLA_SEVERITIES) {
    const own = versions.filter((v) => v.severity === s).sort((a, b) => toMicros(a.effective_from) - toMicros(b.effective_from) || a.id - b.id);
    own.forEach((v, i) => {
      const prev = own[i - 1];
      const starting = i === 0 && v.set_by === null;
      const part = (before: number | undefined, after: number) => (before === undefined || before === after ? daysText(after) : `${daysText(before)} → ${daysText(after)}`);
      lines.push({
        id: v.id, severity: s, at: v.set_at, starting,
        by: starting ? "Starting values" : v.set_by === null ? "Former user" : names.get(v.set_by) ?? "Former user",
        reply: part(prev?.reply_days, v.reply_days), close: part(prev?.close_days, v.close_days),
      });
    });
  }
  return lines.sort((a, b) => toMicros(b.at) - toMicros(a.at) || b.id - a.id);
}
