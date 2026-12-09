// Task 596 — live accuracy eval of the AI email triage. NEEDS ALLEN'S OK BEFORE RUNNING: the repo's .env is production, so this reads prod
// llm_config, writes prod llm_invocation_logs (layer email_triage) and sends the fixture text to the model provider.
// The fixtures hold REAL client text and stay outside the repo (session scratchpad). Format: JSON array of
//   { "id": "TKT-21250", "subject": "...", "from": "x@domain", "text": "...", "html": null,
//     "expect": { "ticket": "TICKET"|"NON_TICKET", "reason"?: "...", "severity"?: ["CRITICAL"], "mood"?: ["NEUTRAL","FRUSTRATED"] } }
// Usage: npx tsx --env-file=.env.local _docs/task/596-triage-eval.ts <fixtures.json>
// Prints one line per fixture and a summary; the key number is false hides (expected TICKET, answered NON_TICKET at ≥ 80). Needs migration 235
// (the email_triage llm_config row); stores nothing in inbox_triage.
import { readFileSync } from "node:fs";
import { createTriageBudget, logTriageCall, triageNewThread } from "../../src/lib/desk/triage-server";
import { DEFAULT_THRESHOLD } from "../../src/lib/desk/triage";

type Fixture = {
  id: string; subject: string; from: string; text: string | null; html: string | null;
  expect: { ticket: "TICKET" | "NON_TICKET"; reason?: string; severity?: string[]; mood?: string[] };
};

async function main() {
  const path = process.argv[2];
  if (!path) throw new Error("usage: 596-triage-eval.ts <fixtures.json>");
  const fixtures = JSON.parse(readFileSync(path, "utf8")) as Fixture[];
  const budget = createTriageBudget(Number.POSITIVE_INFINITY);
  let falseHides = 0, ticketOk = 0, sevOk = 0, sevN = 0, moodOk = 0, moodN = 0, failed = 0;
  for (const f of fixtures) {
    const r = await triageNewThread({ subject: f.subject, senderAddress: f.from, html: f.html, text: f.text, customerId: null }, { mode: "dry_run", threshold: DEFAULT_THRESHOLD }, budget);
    await logTriageCall(r, null);
    const t = r.triage;
    if (!t) { failed++; console.log(`${f.id}  FAIL-OPEN (${r.skipped})  expected ${f.expect.ticket}`); continue; }
    const hides = t.ticket === "NON_TICKET" && t.confidence >= DEFAULT_THRESHOLD;
    if (f.expect.ticket === "TICKET" && hides) falseHides++;
    const tOk = t.ticket === f.expect.ticket && (!f.expect.reason || t.reason === f.expect.reason);
    if (tOk) ticketOk++;
    if (f.expect.severity) { sevN++; if (t.severity && f.expect.severity.includes(t.severity)) sevOk++; }
    if (f.expect.mood) { moodN++; if (f.expect.mood.includes(t.mood)) moodOk++; }
    console.log(`${f.id}  ${tOk ? "ok " : "BAD"}  ${t.ticket}${t.reason ? `/${t.reason}` : ""} ${t.confidence}%  sev ${t.severity ?? "-"}  mood ${t.mood}  quotes found ${Object.values(t.evidence.ok).filter(Boolean).length}/3`);
  }
  console.log(`\nfixtures ${fixtures.length} · FALSE HIDES ${falseHides} · ticket ${ticketOk}/${fixtures.length} · severity ${sevOk}/${sevN} · mood ${moodOk}/${moodN} · failed open ${failed}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
