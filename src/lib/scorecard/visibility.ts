import { getDeveloperAccessibleProjectIds } from "@/lib/projects/access";

// Task 519 — R19 item visibility. The score and every count are team-wide (read with adminClient); the ROWS a viewer gets are limited to
// projects they can already open. Developers are limited to their projects; admin, super_admin, pm, marketing and hr read every project row under RLS
// (migration 048 projects_staff_read); any other role (client, unknown) gets nothing. Rows with no project (inbox tickets) are visible to every staff viewer.
// Hidden rows contribute nothing but a count: no title, display id, project name, UUID or href (limit-rows.ts).
import { viewerScope } from "./limit-rows";
export { limitItems, limitAttention, viewerScope } from "./limit-rows";

/** null = unrestricted (admin, super_admin, pm, marketing, hr), the viewer's projects for a developer, an EMPTY set for anyone else (fail closed). */
export async function viewerProjectFilter(userId: string, role: string): Promise<Set<string> | null> {
  const scope = viewerScope(role);
  if (scope === "all") return null;
  if (scope === "member") return new Set(await getDeveloperAccessibleProjectIds(userId));
  return new Set();
}
