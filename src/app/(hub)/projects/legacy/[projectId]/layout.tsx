import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { V2_ROUTES } from "@/config/constants";
import RecordProjectView from "@/app/(hub)/projects/_shared/_record-project-view";
import { projectHref } from "@/app/(hub)/projects/_classification-tabs";
import { getProjectShell } from "@/app/(hub)/projects/[classification]/[projectId]/_project-shell";

// Task 416 — records "the current user opened this project" for the Projects listing's
// "Recently accessed" sort. [projectId]-level (not (tabs)) so the tab pages and the task / ticket /
// milestone detail routes all count as one open; the layout persists across tab navigation. The
// recorder endpoint ignores unknown and deleted projects, so no existence check is needed here.
//
// Task 592 — a project that has since been classified redirects to its classified page, same
// sub-path and query, plus ?moved=legacy for the one-time toast. The target is derived, never
// stored, and the redirect is a 307 (not 308): browsers cache permanent redirects and a
// classification can still change. Unclassified projects keep rendering here.
export default async function LegacyProjectLayout({
  params,
  children,
}: {
  params: Promise<{ projectId: string }>;
  children: React.ReactNode;
}) {
  const { projectId } = await params;
  const { project, tabs } = await getProjectShell(projectId);

  if (project && tabs.length > 0) {
    // x-pathname is "<path><?query>" (src/proxy.ts); fall back to the project root if it's missing.
    const path = (await headers()).get("x-pathname") ?? "";
    const prefix = `${V2_ROUTES.PROJECTS}/legacy/${projectId}`;
    const [pathname, search = ""] = (path.startsWith(prefix) ? path.slice(prefix.length) : "").split("?");
    const query = new URLSearchParams(search);
    query.set("moved", "legacy");
    redirect(`${projectHref(tabs[0], projectId, pathname.replace(/^\/+/, ""))}?${query}`);
  }

  return (
    <>
      <RecordProjectView projectId={projectId} />
      {children}
    </>
  );
}
