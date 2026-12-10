"use client";

import Link from "next/link";
import { countedOnlyLine, outsideLine, type ScopeResponse } from "../_lib/project-scope-view";
import { usePerformanceFetch } from "./use-performance-fetch";

// Task 612 — "Showing counted projects only (N projects, set in Settings → Projects that count)" on the pages that filter by the list, with a
// link to the list, and "N more on projects that don't count" when rows were left out. With no list for the period nothing is filtered, so only
// the count line can show (it is then 0 and hidden). Alerts and the risk chips are not affected by the list.
// Task 578: `quarter` = the overview's picked past quarter (its own list); omitted = today's.
export function CountedOnlyLine({ outside, className, quarter }: { outside?: number | null; className?: string; quarter?: string | null }) {
  const { data } = usePerformanceFetch<ScopeResponse>(`/api/performance/project-scope?summary=1${quarter ? `&quarter=${encodeURIComponent(quarter)}` : ""}`);
  const more = outsideLine(outside);
  const listed = !!data?.listed && data.counted !== undefined;
  if (!listed && !more) return null;
  return (
    <p className={className ?? "text-[12px] text-slate-500"}>
      {listed && (
        <>
          {countedOnlyLine(data!.counted!)}.{" "}
          <Link href="/performance/project-scope" className="font-semibold text-[#0063D6] hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">See the list</Link>
          {more && " "}
        </>
      )}
      {more}
    </p>
  );
}
