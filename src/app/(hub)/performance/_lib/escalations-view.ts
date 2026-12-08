// Task 526 — pure view logic for /performance/escalations.
import { fmtDay } from "./overview-view";
import { ALL_HANDS_WHEN } from "@/lib/scorecard/escalation";

export const ESC_FILTERS = [
  { key: "all", label: "All" },
  { key: "critical", label: "Critical" },
  { key: "overdue", label: "Overdue" },
  { key: "high_risk", label: "High risk" },
  { key: "stale", label: "Stale" },
] as const;
export type EscFilter = (typeof ESC_FILTERS)[number]["key"];

export type EscRow = {
  type: "task" | "ticket"; id: string; display_id: string | null; title: string; project: string | null; level: string; status: string;
  due: string | null; last_activity_at: string | null; risk_raised_at: string | null; href: string | null;
  assignees: string[]; notified_channels: string[]; recipients: number; no_recipients: boolean;
};
export type EscResponse = {
  items: EscRow[]; counts: Record<string, number>; hidden_count: number; page: number; pages: number; unavailable?: boolean;
  no_recipients?: { level: string; type: string }[]; no_channels?: string[];
};

/** Count shown on a filter chip: the API's visible-item counts. "All" adds every level, including all-hands. */
export function filterCount(counts: Record<string, number> | undefined, f: EscFilter): number {
  if (!counts) return 0;
  if (f === "all") return Object.values(counts).reduce((s, n) => s + (typeof n === "number" ? n : 0), 0);
  return counts[f] ?? 0;
}

export const filterParam = (f: EscFilter) => (f === "all" ? "" : `&level=${f}`);

const CHANNEL_WORD: Record<string, string> = { in_app: "In-app", email: "Email" };
export const channelsText = (c: string[]) => (c.length ? c.map((x) => CHANNEL_WORD[x] ?? x).join(", ") : "Not sent");

export function lastActivityText(iso: string | null): string {
  if (!iso) return "—";
  return fmtDay(iso.slice(0, 10));
}

export function hiddenEscLine(n: number | undefined): string | null {
  return n && n > 0 ? `${n} more escalated item${n === 1 ? "" : "s"} from projects you can't open.` : null;
}

export const LADDER_NOTE = [
  "Stale: in progress with no time log, comment or status change for 2 business days.",
  "High risk: 2 business days left to the committed date.",
  "Critical: 1 business day left, or due today.",
  "Overdue: past the committed date; included in the daily digest.",
  `All hands: ${ALL_HANDS_WHEN}`, // task 582: follows ALL_HANDS_BUSINESS_HOURS_ONLY
] as const;
