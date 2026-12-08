import { cn } from "@/lib/utils";
import { riskChipText } from "@/lib/scorecard/risk-chip";

const TONE: Record<string, string> = {
  critical: "bg-[#FDE8E4] text-[#B42318]", overdue: "bg-[#FDE8E4] text-[#B42318]", all_hands: "bg-[#FDE8E4] text-[#B42318]",
  high_risk: "bg-[#FFF3D6] text-[#8A5A00]", stale: "bg-[#EDF0F7] text-[#5F6A88]",
};

/** Task 526 — the escalation risk level (524) as a pill beside the status. The word is always shown; null and checklist rows render nothing. */
export function RiskChip({ level, kind, className }: { level: string | null | undefined; kind?: string | null; className?: string }) {
  const text = riskChipText(level, kind);
  if (!text) return null;
  return <span title="Escalation level" className={cn("inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-semibold leading-none", TONE[level as string], className)}>{text}</span>;
}
