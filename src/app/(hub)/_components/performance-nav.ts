import { V2_ROUTES } from "@/config/constants";

// Task 521 — the one list of Team Performance pages. The sidebar group (v2-hub-sidebar.tsx) shows the `live` entries as its children,
// and the overview page links to a target only while its entry is live (otherwise plain text, never a dead link).
// A later task (526 escalations / exceptions / measures, 527 spot-checks, 530 improvements / quarters) flips `live` to true on its own
// entry in the same change as its page. Nothing else needs editing.
export type PerformanceNavChild = { key: string; label: string; href: string; live: boolean };

export const PERFORMANCE_CHILDREN: readonly PerformanceNavChild[] = [
  { key: "overview", label: "Overview", href: V2_ROUTES.PERFORMANCE, live: true },
  { key: "escalations", label: "Escalations", href: `${V2_ROUTES.PERFORMANCE}/escalations`, live: true },
  { key: "exceptions", label: "Exceptions", href: `${V2_ROUTES.PERFORMANCE}/exceptions`, live: true },
  { key: "spot-checks", label: "Spot-checks", href: `${V2_ROUTES.PERFORMANCE}/spot-checks`, live: true },
  { key: "improvements", label: "Improvements", href: `${V2_ROUTES.PERFORMANCE}/improvements`, live: true },
  { key: "quarters", label: "Quarter history", href: `${V2_ROUTES.PERFORMANCE}/quarters`, live: true },
  { key: "guide", label: "Guide", href: `${V2_ROUTES.PERFORMANCE}/guide`, live: true },
];

/** Task 530 — the rules page ("How the score works"): not a sidebar entry; linked from the overview header and each measure page. */
export const PERFORMANCE_RULES_HREF = `${V2_ROUTES.PERFORMANCE}/rules`;

/** Sidebar children: only the pages that exist. */
export function performanceNavChildren(): { label: string; href: string }[] {
  return PERFORMANCE_CHILDREN.filter((c) => c.live).map(({ label, href }) => ({ label, href }));
}

/** Pages that are link targets from the overview but are not sidebar entries (526: /performance/[measure] and the outcomes list). */
export const PERFORMANCE_EXTRA_PAGES_LIVE = { measures: true, outcomes: true } as const;

/** Is the page behind this overview link built? Used so the overview shows plain text, not a dead link. */
export function isPerformanceTargetLive(target: "measures" | "outcomes" | "escalations" | "exceptions" | "spot-checks" | "improvements" | "quarters"): boolean {
  if (target === "measures" || target === "outcomes") return PERFORMANCE_EXTRA_PAGES_LIVE[target];
  return PERFORMANCE_CHILDREN.some((c) => c.key === target && c.live);
}
