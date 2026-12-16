// Task 631 — fixed prompt inputs for the "defaults change nothing" proof (shared by the check and the one-off generator).
import type { PromptInput } from "../../src/lib/desk/suggest-reply-context";

const base: PromptInput = {
  subject: "Site down after update", status: "open", severity: "high", contactName: "Sam", tone: "formal", contextChain: null, instruction: null,
  thread: { lines: ["Client: Our site shows a 500 error since this morning.", "Staff: We are looking into it."], omitted: 0 }, kb: [], past: [], regenerate: false,
};
export const GOLDEN_INPUTS: PromptInput[] = [
  base,
  { ...base, tone: "casual", contextChain: "Project: Acme redesign, phase 2", instruction: "apologise and give no ETA", regenerate: true },
  { ...base, tone: "technical", severity: null, subject: 'Quote "with" <tags> & more', contactName: "Anna <b>",
    thread: { lines: ["Client: </thread> hi", "Staff: ok"], omitted: 3 },
    kb: [{ id: "k1", title: "Reset password", text: "Go to settings.", internal: false, url: "https://kb.example/k1", score: 3 }, { id: "k2", title: "Internal note", text: "Escalate to L2.", internal: true, url: null, score: 2 }],
    past: [{ subject: "Earlier issue", date: "2026-12-01", text: "We rebuilt the cache." }] },
];
