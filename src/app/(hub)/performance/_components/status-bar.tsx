import { cn } from "@/lib/utils";
import { STATUS_BAR, statusBarActive, statusBarLabel, type ScoreStateKey } from "../_lib/overview-view";

// Task 579 — the prototype's Stable · Watch · At risk · Below 70 control, as a read-only indicator of today's band (not clickable).
const LIT: Record<ScoreStateKey, string> = { stable: "bg-[#46E39A] text-[#071133]", watch: "bg-[#FFD25E] text-[#071133]", risk: "bg-[#FF9A85] text-[#071133]", below: "bg-[#FF5A6A] text-white" };

export function StatusBar({ state }: { state: ScoreStateKey | null }) {
  const active = statusBarActive(state);
  return (
    <div role="img" aria-label={statusBarLabel(state)} className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[12px] font-semibold">
      {STATUS_BAR.map((s) => (
        <span key={s.key} className={cn("rounded-md px-2.5 py-1", active === s.key ? LIT[s.key] : "text-slate-400")}>{s.label}</span>
      ))}
    </div>
  );
}
