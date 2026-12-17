// Task 666 (R4) — Helpdesk tag names. Pure; mirrors helpdesk_create_tag() in migration 259 (trim, collapse inner
// whitespace, 1–40 characters, unique per customer ignoring case). Checked by _docs/task/666-helpdesk.check.ts.

export const TAG_NAME_MAX = 40;
export const TAGS_PER_CUSTOMER_MAX = 100;

export function normalizeTagName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/** null when valid, else the message to show. */
export function tagNameError(name: string): string | null {
  const n = normalizeTagName(name);
  if (n.length === 0) return "Enter a tag name.";
  if (n.length > TAG_NAME_MAX) return `Keep tag names to ${TAG_NAME_MAX} characters.`;
  return null;
}

export const sameTagName = (a: string, b: string) => normalizeTagName(a).toLowerCase() === normalizeTagName(b).toLowerCase();
