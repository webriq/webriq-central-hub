import { cn } from "@/lib/utils";

const TONE: Record<"good" | "bad" | "neutral" | "wait", string> = {
  good: "bg-[#E3F5EA] text-[#177E48]", bad: "bg-[#FDE8E4] text-[#B42318]", neutral: "bg-slate-100 text-slate-600", wait: "bg-[#FFF3D6] text-[#8A5A00]",
};

/** Hand-rolled status pill: the word always carries the meaning, colour only reinforces it. */
export function Pill({ tone, children, className }: { tone: keyof typeof TONE; children: React.ReactNode; className?: string }) {
  return <span className={cn("inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-semibold", TONE[tone], className)}>{children}</span>;
}
