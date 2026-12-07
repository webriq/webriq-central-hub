import { LayoutGrid } from "lucide-react";

// Task 535 — the Projects page title, shared by ListingShell and the route loading skeletons so they
// line up exactly. No bottom padding: each listing's own sticky header opens with `pt-6`.
export function ProjectsTitle() {
  return (
    <div className="max-w-350 mx-auto px-8 pt-6">
      <div className="flex items-center gap-2.5">
        <LayoutGrid size={20} className="text-[#5F6A88]" />
        <h1 className="font-heading text-[22px] font-bold tracking-[-0.02em] text-[#0B1533]">
          Projects
        </h1>
      </div>
    </div>
  );
}

/** Page background; with a nav panel the page is exactly <main>'s height on md+ (task 535). */
export const PROJECTS_PAGE_CLASS = "min-h-full bg-[#F4F6FB]";
export const PROJECTS_PANEL_PAGE_CLASS = "min-h-full bg-[#F4F6FB] md:h-full";
