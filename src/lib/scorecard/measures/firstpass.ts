import { guardUnavailable } from "../paginate";
import { firstPassCounts } from "../acceptance";
import { loadReviews, recordedOn, type ReviewRow } from "./acceptance-data";
import type { MeasureItem, MeasurePeriod, MeasureResult } from "./types";

// Task 523 — first-pass acceptance (D4, R5): the share of FIRST submissions the client accepted (accepted or accepted with minor
// changes). `new_request` is excluded; a later round (submission_no > 1) never counts. By the date the outcome was recorded (Manila).
// An exit that has no outcome yet is not in this table, so it is not counted (and is listed as "missing" until recorded, O3).
const NOTE: Record<string, string> = {
  accepted: "Accepted",
  accepted_minor: "Accepted with minor changes",
  major_correction: "Major correction",
};

function toItem(r: ReviewRow, good: boolean): MeasureItem {
  const why = r.return_reason ? `: ${r.return_reason.replace(/_/g, " ")}` : "";
  return {
    type: r.entity_type, id: r.entity_id, display_id: r.display_id, title: r.title, project: r.project, project_id: r.project_id,
    committed: null, done: recordedOn(r), outcome: good ? "good" : "missed",
    outcome_note: `${NOTE[r.outcome] ?? r.outcome}${why}${r.note ? ` (${r.note})` : ""}`, exception_id: null, href: r.href,
  };
}

export async function loadFirstPass(period: MeasurePeriod): Promise<MeasureResult> {
  return guardUnavailable(async () => {
    const rows = (await loadReviews(period)).filter((r) => r.submission_no === 1 && r.outcome !== "new_request");
    const counts = firstPassCounts(rows);
    const items = rows.map((r) => toItem(r, r.outcome === "accepted" || r.outcome === "accepted_minor"));
    return { good: counts.good, total: counts.total, items, attention: [] };
  });
}
