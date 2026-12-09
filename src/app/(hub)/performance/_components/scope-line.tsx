"use client";

import Link from "next/link";
import { countLine, type ScopeResponse } from "../_lib/project-scope-view";
import { usePerformanceFetch } from "./use-performance-fetch";

// Task 597 — "Counting N projects (Q1 2027)" under a measure's header, with a link to the read-only list. Nothing is shown for roles that can't
// read the list, before the trial, or while the request is loading or failed.
export function ScopeLine() {
  const { data } = usePerformanceFetch<ScopeResponse>("/api/performance/project-scope?summary=1");
  if (!data || !data.quarter || !data.label || data.total === undefined || data.counted === undefined) return null;
  return (
    <p className="text-[12px] text-slate-500">
      {countLine(data.label, !!data.listed, data.counted, data.total)}.{" "}
      <Link href="/performance/project-scope" className="font-semibold text-[#0063D6] hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">See the list</Link>
    </p>
  );
}
