// Task 575 — the Kickoff autosave's "did the user change anything?" rule, pure so _kickoff-save.check.ts can prove it.
// Root cause of 575: the baseline was built from the raw initial state (`competitorUrls: [""]`, the visible empty input) while the
// payload filtered blanks (`[]`), so an untouched form looked dirty and PATCHed wizard-data on open. Now the baseline and every later
// payload go through the SAME kickoffPayload(), so unedited state always equals its own baseline.

// Matches ../_onboarding-wizard.tsx's ContactEntry shape exactly.
export type ContactEntry = { fullName: string; position: string; email: string; phone: string; socialMedia: string };

export type KickoffState = { contacts: ContactEntry[]; websiteUrl: string; competitorUrls: string[]; businessFacts: string };

/** The form state for saved kickoff data. At least one visible competitor row (an empty array leaves nothing to type into). */
export function initialKickoffState(data: Record<string, unknown>): KickoffState {
  const saved = data.competitorUrls as string[] | undefined;
  return {
    contacts: (data.contacts as ContactEntry[]) ?? [],
    websiteUrl: (data.websiteUrl as string) ?? "",
    competitorUrls: saved?.length ? saved : [""],
    businessFacts: (data.businessFacts as string) ?? "",
  };
}

/** What is sent to the server: the single normalisation (blank competitor URLs are dropped, the rest is trimmed). */
export function kickoffPayload(s: KickoffState) {
  return { contacts: s.contacts, websiteUrl: s.websiteUrl, competitorUrls: s.competitorUrls.map((u) => u.trim()).filter(Boolean), businessFacts: s.businessFacts };
}

export const kickoffJson = (s: KickoffState): string => JSON.stringify(kickoffPayload(s));

/** True when the state would send something other than what is already saved (or in flight). */
export function isKickoffDirty(s: KickoffState, lastSavedJson: string): boolean {
  return kickoffJson(s) !== lastSavedJson;
}
