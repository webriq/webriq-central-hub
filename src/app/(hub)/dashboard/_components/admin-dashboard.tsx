"use client";

import type { LateNoteLines } from "@/lib/dashboard/layout-hints";
import PMDashboard from "./pm-dashboard";

interface Props {
  userId: string;
  displayName: string | null;
  role: string | null;
  excludeTest: boolean;
  initialProgrammeCount: number;
  greetingHidden: boolean;
  lateNoteLines: LateNoteLines;
}

export default function AdminDashboard({ displayName, role, excludeTest, initialProgrammeCount, greetingHidden, lateNoteLines }: Props) {
  return <PMDashboard displayName={displayName} role={role} excludeTest={excludeTest} initialProgrammeCount={initialProgrammeCount} greetingHidden={greetingHidden} lateNoteLines={lateNoteLines} />;
}
