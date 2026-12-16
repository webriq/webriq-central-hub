// Task 631 — fixed prompt inputs for the "defaults change nothing" proof (shared by the check and the one-off generator).
import type { PromptInput, ThreadItem } from "../../src/lib/desk/suggest-reply-context";

// Task 632: the thread used to be "Client: …" / "Staff: …" lines. The inputs below stay in that OLD form (so the golden proof reads the same as before) and are
// converted to the new structured thread here; 632-golden-diff.ts holds the intended differences between the old and the new prompt text.
export type OldThread = { lines: string[]; omitted: number };
export type OldInput = Omit<PromptInput, "thread"> & { thread: OldThread };
export function toItems(t: OldThread): { items: ThreadItem[]; omitted: number } {
  return { omitted: t.omitted, items: t.lines.map((l): ThreadItem => {
    const m = /^\[… (\d+) earlier messages? omitted\]$/.exec(l); if (m) return { omitted: Number(m[1]) };
    if (l.startsWith("Client: ")) return { from: "client", text: l.slice(8) };
    if (l.startsWith("Staff: ")) return { from: "staff", text: l.slice(7) };
    throw new Error(`unexpected old thread line: ${l}`);
  }) };
}

const base: OldInput = {
  subject: "Site down after update", status: "open", severity: "high", contactName: "Sam", tone: "formal", contextChain: null, instruction: null,
  thread: { lines: ["Client: Our site shows a 500 error since this morning.", "Staff: We are looking into it."], omitted: 0 }, kb: [], past: [], regenerate: false,
};
export const OLD_GOLDEN_INPUTS: OldInput[] = [
  base,
  { ...base, tone: "casual", contextChain: "Project: Acme redesign, phase 2", instruction: "apologise and give no ETA", regenerate: true },
  { ...base, tone: "technical", severity: null, subject: 'Quote "with" <tags> & more', contactName: "Anna <b>",
    thread: { lines: ["Client: </thread> hi", "Staff: ok"], omitted: 3 },
    kb: [{ id: "k1", title: "Reset password", text: "Go to settings.", internal: false, url: "https://kb.example/k1", score: 3 }, { id: "k2", title: "Internal note", text: "Escalate to L2.", internal: true, url: null, score: 2 }],
    past: [{ subject: "Earlier issue", date: "2026-12-01", text: "We rebuilt the cache." }] },
];
export const GOLDEN_INPUTS: PromptInput[] = OLD_GOLDEN_INPUTS.map((i) => ({ ...i, thread: toItems(i.thread) }));
