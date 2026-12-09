// Task 597 — the guard for the project-list routes: guardPerformance (a session, a staff role, nav.team_performance), then the roles the table's
// RLS lets read it (admin, super_admin, pm; migration 234). Only admin and super_admin may write. HR, marketing and developers never get here.
import { NextResponse } from "next/server";
import { guardPerformance } from "./guard";

const READERS = ["admin", "super_admin", "pm"];
const WRITERS = ["admin", "super_admin"];

export async function guardProjectScope(): Promise<{ userId: string; role: string; canEdit: boolean } | NextResponse> {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;
  if (!READERS.includes(guard.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return { ...guard, canEdit: WRITERS.includes(guard.role) };
}

/** Page-level twin: may this role read the list? (the page itself is behind requirePerformanceViewer) */
export const canReadProjectScope = (role: string): boolean => READERS.includes(role);
