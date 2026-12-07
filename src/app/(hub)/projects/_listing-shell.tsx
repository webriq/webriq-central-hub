"use client";

import { useEffect, type ReactNode } from "react";
import { useLastTab } from "./_use-last-tab";
import type { ProjectsTabId } from "./_classification-tabs";
import { PanelFrame } from "./_nav-panel/_panel-parts";
import { PROJECTS_PAGE_CLASS, PROJECTS_PANEL_PAGE_CLASS, ProjectsTitle } from "./_projects-title";

// Shared header for the /projects/<slug> (task 473) and /projects/legacy listing routes (task 279; simplified
// again in a task 361 follow-up). Classification switching now happens via seven sidebar links
// under the "Projects" nav group (v2-hub-sidebar.tsx) rather than an in-page tab strip — the two
// tab-strip designs this file used to render (task 279's badge + switch-link, then task 361's
// seven-pill row) are both gone; this header is title-only. The active classification/count still
// shows in each listing's own toolbar ("N StackShift I projects", _v2-listing/_onboarding-list.tsx).
//
// Fixed-light — was previously isDark-aware via usePMSettings' `theme` setting, but the only UI
// that ever wrote that setting lived in the pre-migration hub's Settings tab, retired (moved to
// the unrouted `_hub_(OLD)`) by task 255. Any browser with a stale `theme: "dark"` value from
// before that retirement had this page permanently stuck dark with no way to switch back. Matches
// the PM dashboard's existing "fixed-light" precedent for the v2.0 redesign.

// Task 534 — optional nav panel (By product / By customer): `aside` sits left of the page on md+,
// `chips` is its phone variant, shown under the title.
export default function ListingShell({
  activeTab, panel, children,
}: {
  activeTab: ProjectsTabId;
  panel?: { aside: ReactNode; chips?: ReactNode };
  children: ReactNode;
}) {
  const { setLastTab } = useLastTab();

  // Remember whichever tab is currently being viewed, so bare `/projects` (reached via the
  // sidebar's "Projects" parent icon) lands back here.
  useEffect(() => {
    setLastTab(activeTab);
  }, [activeTab, setLastTab]);

  // Task 535 — with a panel the page is exactly <main>'s height on md+ and PanelFrame's right column
  // scrolls, so the panel always reaches the bottom of the window and the page never overflows it.
  return panel ? (
    <div className={PROJECTS_PANEL_PAGE_CLASS}>
      <PanelFrame aside={panel.aside} chips={panel.chips} header={<ProjectsTitle />}>
        {children}
      </PanelFrame>
    </div>
  ) : (
    <div className={PROJECTS_PAGE_CLASS}>
      <ProjectsTitle />
      <div>{children}</div>
    </div>
  );
}
