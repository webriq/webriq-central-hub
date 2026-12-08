// Task 519 — moved to src/lib/projects/access.ts so the scorecard (R19) can share it; this path re-exports it for the existing listings and pages.
export { getDeveloperAccessibleProjectIds, isProjectVisibleToCurrentUser } from "@/lib/projects/access";
