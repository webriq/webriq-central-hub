// Task 575 — checks for _kickoff-save.ts.   npx tsx "src/app/(hub)/projects/[classification]/[projectId]/onboarding-workspace/_kickoff-save.check.ts"
import { initialKickoffState, isKickoffDirty, kickoffJson, type ContactEntry, type KickoffState } from "./_kickoff-save";

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); } else console.log(`ok   ${name}`);
}

const contact: ContactEntry = { fullName: "Jordan Lee", position: "Ops", email: "j@x.com", phone: "+1 555 0100", socialMedia: "@jl" };
const fixtures: [string, Record<string, unknown>][] = [
  ["never saved (the 575 case: competitorUrls defaults to [''])", {}],
  ["saved with no competitor URLs ([]), the case that re-saved on EVERY open", { contacts: [], websiteUrl: "", competitorUrls: [], businessFacts: "" }],
  ["saved with whitespace-only competitor URLs", { competitorUrls: ["  ", ""] }],
  ["saved with untrimmed URLs", { websiteUrl: "https://a.com", competitorUrls: ["  https://b.com  ", "https://c.com"] }],
  ["fully populated", { contacts: [contact], websiteUrl: "https://a.com", competitorUrls: ["https://b.com"], businessFacts: "<p>Hi</p>" }],
];

// 1. Opening (no edit) is never dirty: the baseline is built from the same state through the same function.
for (const [name, data] of fixtures) {
  const s = initialKickoffState(data);
  eq(`open: not dirty, ${name}`, isKickoffDirty(s, kickoffJson(initialKickoffState(data))), false);
}
// The pre-fix baseline (raw state) really was different for the never-saved case, which is what fired the save.
const raw = initialKickoffState({});
eq("pre-fix baseline differed for the never-saved case (documents the bug)", JSON.stringify({ contacts: raw.contacts, websiteUrl: raw.websiteUrl, competitorUrls: raw.competitorUrls, businessFacts: raw.businessFacts }) !== kickoffJson(raw), true);

// 2. A real edit is dirty, for each field.
const base: KickoffState = initialKickoffState({ contacts: [contact], websiteUrl: "https://a.com", competitorUrls: ["https://b.com"], businessFacts: "<p>Hi</p>" });
const baseJson = kickoffJson(base);
const edits: [string, KickoffState][] = [
  ["contact name", { ...base, contacts: [{ ...contact, fullName: "Jordan L." }] }],
  ["contact added", { ...base, contacts: [...base.contacts, { fullName: "", position: "", email: "", phone: "", socialMedia: "" }] }],
  ["contact removed", { ...base, contacts: [] }],
  ["website url", { ...base, websiteUrl: "https://a.org" }],
  ["competitor url changed", { ...base, competitorUrls: ["https://z.com"] }],
  ["competitor url added", { ...base, competitorUrls: ["https://b.com", "https://z.com"] }],
  ["competitor url removed", { ...base, competitorUrls: [""] }],
  ["business facts", { ...base, businessFacts: "<p>Hello</p>" }],
];
for (const [name, s] of edits) eq(`edit is dirty: ${name}`, isKickoffDirty(s, baseJson), true);

// 3. Touched, then reverted to the original: not dirty (nothing to save).
eq("touched then reverted: website url", isKickoffDirty({ ...base, websiteUrl: "https://a.org" }, baseJson) && !isKickoffDirty({ ...base, websiteUrl: "https://a.com" }, baseJson), true);
eq("touched then reverted: added a blank competitor row then removed it", isKickoffDirty({ ...base, competitorUrls: ["https://b.com", ""] }, baseJson), false);
eq("touched then reverted: typed spaces into an empty row only", isKickoffDirty(initialKickoffState({}), kickoffJson(initialKickoffState({}))) || isKickoffDirty({ ...initialKickoffState({}), competitorUrls: ["   "] }, kickoffJson(initialKickoffState({}))), false);

// 4. After a successful save the saved value is the baseline: the same state is clean; the next edit is dirty again.
const edited = { ...base, websiteUrl: "https://a.org" };
const afterSave = kickoffJson(edited);
eq("after save: same state clean", isKickoffDirty(edited, afterSave), false);
eq("after save: next edit dirty", isKickoffDirty({ ...edited, businessFacts: "<p>x</p>" }, afterSave), true);
// On failure the previous baseline is restored, so the edited state is still dirty (the next real edit retries).
eq("after a failed save the baseline is restored: the edit is still dirty", isKickoffDirty(edited, baseJson), true);

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall kickoff-save checks passed");
process.exit(failed ? 1 : 0);
