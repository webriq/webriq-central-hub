import { NextResponse } from "next/server";

// Task 581 — what a Team Performance GET route answers when computing the score throws (a failed read, or the test scope
// could not be read: TestScopeError fails closed). Always a JSON body, never a bare 500, so the page shows its error state.
export const SCORE_UNAVAILABLE = "score_unavailable";

export function scoreUnavailable(where: string, err: unknown): NextResponse {
  console.error(`[${where}] score unavailable:`, err instanceof Error ? `${err.name}: ${err.message}` : err);
  return NextResponse.json({ error: SCORE_UNAVAILABLE }, { status: 503 });
}
