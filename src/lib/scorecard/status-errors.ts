// Task 584 — readable text for a rejected status or due-date save (pure; run by status-errors.check.ts).
// The dialogs ask first, so these only show when a write still reaches the server without an answer (an old tab, a role the UI didn't expect).

export const ACCEPTANCE_REQUIRED_TEXT = "Record the client's answer to move this out of For client approval.";
export const DATE_CHANGE_REQUIRED_TEXT = "A reason is required to move a due date later. Change it from the Due date field so the dialog can ask.";

/** The `error` field of a failed JSON response, or "HTTP <status>" when there is none. */
export async function errorCode(res: Response): Promise<string> {
  return ((await res.clone().json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
}

/** The server's error code (or message) -> text for a toast. Anything else is shown as the server worded it. */
export function readableStatusError(err: string | null | undefined, fallback = "Couldn't save the change."): string {
  if (err === "acceptance_required") return ACCEPTANCE_REQUIRED_TEXT;
  if (err === "date_change_required") return DATE_CHANGE_REQUIRED_TEXT;
  return err ? `${fallback} ${err}` : fallback;
}
