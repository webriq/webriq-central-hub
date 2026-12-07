// Task 535 — plain module (no "use client") so server components such as the loading skeletons can
// read these too: fixed entry heights for the list windowing + skeletons, and the panel width
// classes (expanded vs the collapsed rail, driven by projects/layout.tsx's data-projects-panel).

/** Fixed entry heights (px) — the list windowing math and the skeletons rely on them. */
export const ENTRY_HEIGHT = { row: 36, recent: 48, heading: 28 } as const;
export type EntryKind = keyof typeof ENTRY_HEIGHT;
export const ENTRY_CLASS: Record<EntryKind, string> = { row: "h-9", recent: "h-12", heading: "h-7" };

/** Width classes, expanded vs collapsed rail — shared with _panel-skeleton.tsx. */
export const ASIDE_CLASS =
  "hidden md:flex h-full w-56 shrink-0 flex-col border-r border-[#E2E7F2] bg-white group-data-[projects-panel=collapsed]/projects:w-12";
export const EXPANDED_CLASS = "flex min-h-0 flex-1 flex-col group-data-[projects-panel=collapsed]/projects:hidden";
export const RAIL_CLASS = "hidden flex-col items-center gap-3 py-4 group-data-[projects-panel=collapsed]/projects:flex";
