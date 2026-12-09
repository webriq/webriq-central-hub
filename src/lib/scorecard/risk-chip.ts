// Task 526 — what the risk chip on task / ticket rows says. Pure (run by risk-chip.check.ts). The chip is separate from the person-set priority.
import { isRiskCleared } from "./escalation";
export const RISK_CHIP_WORD: Record<string, string> = { critical: "Critical", overdue: "Overdue", high_risk: "High risk", stale: "Stale", all_hands: "All hands" };

/** The item the chip sits on (task 589): with it, a status the run clears (isRiskCleared) hides the chip until the next run clears the level. */
export type RiskChipItem = { type: "task" | "ticket"; status: string | null | undefined };

/** The chip's text, or null when nothing is shown: no level, an unknown level, a checklist row, or an item whose status is now cleared. */
export function riskChipText(level: string | null | undefined, kind?: string | null, item?: RiskChipItem): string | null {
  if (!level || kind === "checklist") return null;
  if (item && isRiskCleared(item.type, item.status)) return null;
  return RISK_CHIP_WORD[level] ?? null;
}
