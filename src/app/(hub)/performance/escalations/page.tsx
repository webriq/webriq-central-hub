import type { Metadata } from "next";
import { requirePerformanceViewer } from "../_lib/page-guard";
import { EscalationsView } from "../_components/escalations-view";

export const metadata: Metadata = { title: "Escalations · Team Performance" };
export const dynamic = "force-dynamic";

export default async function EscalationsPage() {
  await requirePerformanceViewer();
  return (
    <div className="mx-auto w-full max-w-7xl p-4 md:p-6">
      <EscalationsView />
    </div>
  );
}
