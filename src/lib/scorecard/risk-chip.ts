// Task 526 — what the risk chip on task / ticket rows says. Pure (run by risk-chip.check.ts). The chip is separate from the person-set priority.
export const RISK_CHIP_WORD: Record<string, string> = { critical: "Critical", overdue: "Overdue", high_risk: "High risk", stale: "Stale", all_hands: "All hands" };

/** The chip's text, or null when nothing is shown: no level, an unknown level, or a checklist row. */
export function riskChipText(level: string | null | undefined, kind?: string | null): string | null {
  if (!level || kind === "checklist") return null;
  return RISK_CHIP_WORD[level] ?? null;
}
