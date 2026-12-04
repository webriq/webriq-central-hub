"use client";

import PMDashboard from "./pm-dashboard";

interface Props {
  userId: string;
  displayName: string | null;
  role: string | null;
  excludeTest: boolean;
  initialProgrammeCount: number;
  greetingHidden: boolean;
}

export default function AdminDashboard({ displayName, role, excludeTest, initialProgrammeCount, greetingHidden }: Props) {
  return <PMDashboard displayName={displayName} role={role} excludeTest={excludeTest} initialProgrammeCount={initialProgrammeCount} greetingHidden={greetingHidden} />;
}
