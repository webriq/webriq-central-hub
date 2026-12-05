"use client";

import PMDashboard from "./pm-dashboard";
import type { TilesReserve } from "@/lib/dashboard/layout-hints";

interface Props {
  userId: string;
  displayName: string | null;
  role: string | null;
  excludeTest: boolean;
  initialProgrammeCount: number;
  greetingHidden: boolean;
  tilesMinHeight: TilesReserve;
}

export default function AdminDashboard({ displayName, role, excludeTest, initialProgrammeCount, greetingHidden, tilesMinHeight }: Props) {
  return <PMDashboard displayName={displayName} role={role} excludeTest={excludeTest} initialProgrammeCount={initialProgrammeCount} greetingHidden={greetingHidden} tilesMinHeight={tilesMinHeight} />;
}
