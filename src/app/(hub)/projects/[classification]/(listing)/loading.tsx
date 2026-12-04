import { HeaderSkeleton, RowSkeletonList, ToolbarSkeleton } from "../../_v2-listing/_list-skeleton";
import { PanelFrame } from "../../_nav-panel/_panel-parts";
import { PanelSkeleton, ProductsChipsSkeleton } from "../../_nav-panel/_panel-skeleton";
import { PROJECTS_PANEL_PAGE_CLASS, ProjectsTitle } from "../../_projects-title";

// Route group so the listing skeleton covers only the listing, not [projectId] / status-report.
// Task 535 — the full frame (panel + title + listing) so loading → loaded doesn't shift; the panel's
// width follows data-projects-panel (projects/layout.tsx) exactly like the real one.
export default function ClassificationListingLoading() {
  return (
    <div className={PROJECTS_PANEL_PAGE_CLASS}>
      <PanelFrame aside={<PanelSkeleton variant="products" />} chips={<ProductsChipsSkeleton />} header={<ProjectsTitle />}>
        <div className="max-w-350 mx-auto px-4 sm:px-8 pt-6 pb-4">
          <HeaderSkeleton />
          <ToolbarSkeleton />
          <div className="mt-5">
            {/* Task 481 — List is the default view, so first load shows row skeletons. */}
            <RowSkeletonList count={9} />
          </div>
        </div>
      </PanelFrame>
    </div>
  );
}
