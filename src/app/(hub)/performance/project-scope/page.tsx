import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { V2_ROUTES } from "@/config/constants";
import { canReadProjectScope } from "@/lib/scorecard/project-scope-guard";
import { requirePerformanceViewer } from "../_lib/page-guard";
import { PageHeader } from "../_components/page-header";
import { ProjectScopeEditor } from "../_components/project-scope-editor";

export const metadata: Metadata = { title: "Projects that count · Team Performance" };
export const dynamic = "force-dynamic";

// Task 597 — the read-only "Projects that count" list for PMs (admins edit it in Settings). The shared Team Performance gate first
// (session + can("nav.team_performance")), then the roles the table's RLS lets read it (admin, super_admin, pm), like the API routes.
export default async function ProjectScopePage() {
  const viewer = await requirePerformanceViewer();
  if (!canReadProjectScope(viewer.role)) redirect(V2_ROUTES.DASHBOARD);
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 md:p-6">
      <PageHeader title="Projects that count" subtitle="The projects Team Performance scores each quarter. Read-only here." />
      <ProjectScopeEditor canEdit={false} />
    </div>
  );
}
