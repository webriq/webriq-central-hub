import { guardUnavailable } from "../paginate";
import { isRework, reworkCounts } from "../acceptance";
import { loadReviews, recordedOn, type ReviewRow } from "./acceptance-data";
import type { MeasureItem, MeasurePeriod, MeasureResult } from "./types";

// Task 523 — rework (D4, R5): the share of submissions the client sent back because the work was not done as instructed
// (major_correction + not_as_instructed). LOWER IS BETTER: `good` is the number REWORKED (matching score.ts's "max_share"), `total` is
// every submission, `new_request` excluded. Every round counts. client_changed / new_scope corrections are not rework.
function toItem(r: ReviewRow): MeasureItem {
  const reworked = isRework(r);
  return {
    type: r.entity_type, id: r.entity_id, display_id: r.display_id, title: r.title, project: r.project, project_id: r.project_id,
    committed: null, done: recordedOn(r), outcome: reworked ? "missed" : "good",
    outcome_note: reworked
      ? `Reworked: not as instructed${r.note ? ` (${r.note})` : ""}`
      : r.outcome === "major_correction" ? `Corrected, not rework: ${(r.return_reason ?? "").replace(/_/g, " ")}` : null,
    exception_id: null, href: r.href,
  };
}

export async function loadRework(period: MeasurePeriod): Promise<MeasureResult> {
  return guardUnavailable(async () => {
    const rows = (await loadReviews(period)).filter((r) => r.outcome !== "new_request");
    const counts = reworkCounts(rows);
    return { good: counts.good, total: counts.total, items: rows.map(toItem), attention: [] };
  });
}
