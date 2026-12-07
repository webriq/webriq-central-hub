import { PanelFrame } from "../_nav-panel/_panel-parts";
import { CustomersPhoneListSkeleton, PanelSkeleton } from "../_nav-panel/_panel-skeleton";
import { PROJECTS_PANEL_PAGE_CLASS, ProjectsTitle } from "../_projects-title";
import { CustomerViewSkeleton } from "./_customer-view-skeleton";

// Task 535 — mirrors customers/page.tsx: panel + title + (phone) customer list / (md+) customer view.
export default function ProjectsByCustomerLoading() {
  return (
    <div className={PROJECTS_PANEL_PAGE_CLASS}>
      <PanelFrame aside={<PanelSkeleton variant="customers" />} header={<ProjectsTitle />}>
        <CustomersPhoneListSkeleton />
        <div className="hidden md:block">
          <CustomerViewSkeleton />
        </div>
      </PanelFrame>
    </div>
  );
}
