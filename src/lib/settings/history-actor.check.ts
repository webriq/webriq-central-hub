// Run: npx tsx src/lib/settings/history-actor.check.ts
import { historyActor, SYSTEM_ACTOR, UNKNOWN_ACTOR } from "./history-actor";

const names = new Map<string, string | null>([["a", "Ana"], ["b", null], ["c", "  "]]);
const cases: [string, string | null, string][] = [
  ["null → System", null, SYSTEM_ACTOR],
  ["named profile", "a", "Ana"],
  ["profile without a name", "b", UNKNOWN_ACTOR],
  ["blank name", "c", UNKNOWN_ACTOR],
  ["unreadable profile", "z", UNKNOWN_ACTOR],
];
let bad = 0;
for (const [label, id, want] of cases) {
  const got = historyActor(id, names);
  if (got !== want) { bad++; console.log(`FAIL ${label}: got "${got}", want "${want}"`); } else console.log(`ok   ${label}`);
}
if (bad) process.exit(1);
