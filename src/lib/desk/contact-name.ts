// Task 632 — the contact-name helpers. `resolveContactName` moved here from desk/inbox/_resolve.ts (which re-exports it) so Suggest reply and the ticket page use
// ONE rule. `greetingName` decides whether a name is fit to greet a client with: it must be a real person's name, never an email address, "there", "Guest" or a
// placeholder, and it is capped in length. Names are client data: the prompt escapes them, and a name is never an instruction.

export type ContactRow = {
  external_id: string | null;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
};

export function resolveContactName(ticket: { requester_email: string | null }, contact: ContactRow | undefined): string {
  if (contact?.full_name) return contact.full_name;
  const composed = [contact?.first_name, contact?.last_name].filter(Boolean).join(" ").trim();
  if (composed) return composed;
  if (contact?.email) return contact.email;
  if (ticket.requester_email) return ticket.requester_email;
  return "Guest";
}

export const GREETING_NAME_MAX = 60;
const NOT_A_NAME = /^(?:there|guest|unknown|anonymous|customer|client|user|n\/?a|none|null|undefined|no[-_ ]?reply|noreply|support|helpdesk|admin|team)$/i;

/** A clean greeting name, or null. Collapses whitespace, drops control characters, caps the length; rejects an email address, a placeholder ([Name], {{name}}, %NAME%,
 *  <name>), a word that is not a name ("there", "Guest", "unknown"…) and anything without a letter. */
export function greetingName(raw: string | null | undefined): string | null {
  const name = (raw ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim().slice(0, GREETING_NAME_MAX).trim();
  if (!name || !/\p{L}/u.test(name)) return null;
  if (name.includes("@") || /^\[.*\]$|^\{.*\}$|^<.*>$|^%.*%$|\{\{|\}\}/.test(name) || NOT_A_NAME.test(name)) return null;
  return name;
}

/** The first usable name: the customer's stored contact name, else the name the ticket page shows (resolveContactName), else null. */
export function pickGreetingName(customerContactName: string | null | undefined, ticket: { requester_email: string | null }, contact: ContactRow | undefined): string | null {
  return greetingName(customerContactName) ?? greetingName(resolveContactName(ticket, contact));
}
