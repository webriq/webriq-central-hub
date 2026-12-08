import type { Metadata } from "next";
import { requirePerformanceViewer } from "../_lib/page-guard";
import { ExceptionsView } from "../_components/exceptions-view";

export const metadata: Metadata = { title: "Exceptions · Team Performance" };
export const dynamic = "force-dynamic";

export default async function ExceptionsPage() {
  const { role } = await requirePerformanceViewer();
  return (
    <div className="mx-auto w-full max-w-7xl p-4 md:p-6">
      <ExceptionsView role={role} />
    </div>
  );
}
