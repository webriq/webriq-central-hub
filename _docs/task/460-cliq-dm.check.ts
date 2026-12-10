// Task 460 — run: npx tsx _docs/task/460-cliq-dm.check.ts
import assert from "node:assert/strict";
import { buildStatusMessage, MAX_DM_RECIPIENTS, taskPath, withLink } from "../../src/lib/cliq/logic";
import { TASK_STATUS_LABEL } from "../../src/lib/tasks/status-labels";
import { extractMentionIds, resolveMentionRecipients } from "../../src/lib/comments/mentions";

const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", ACTOR = "33333333-3333-4333-8333-333333333333";

// Status text: actor, display id, title, both labels.
const msg = buildStatusMessage({ actorName: "Mark", displayId: "ABC-T0001", title: "Fix nav", from: "in_progress", to: "ready_for_qa" });
assert.equal(msg, 'Mark changed the status of ABC-T0001 "Fix nav" from In Progress to Ready for QA/QC');
assert.match(buildStatusMessage({ actorName: " ", displayId: null, title: null, from: "open", to: "closed" }), /^A teammate changed the status of a task from Open to Closed$/);

// Link line: absolute, trailing slash trimmed; none without app URL or path.
const path = taskPath("46305B0C-PROJ-01", "ABC-T0001");
assert.equal(path, "/projects/v2/46305B0C-PROJ-01/tasks/ABC-T0001");
assert.equal(withLink(msg, path, "https://hub.example.com/"), `${msg}\nhttps://hub.example.com/projects/v2/46305B0C-PROJ-01/tasks/ABC-T0001`);
assert.equal(withLink(msg, path, undefined), msg);
assert.equal(withLink(msg, taskPath(null, "X"), "https://hub.example.com"), msg);

// Status recipients reuse resolveMentionRecipients: assignees ∪ creator − actor, deduped, staff only.
const staff = new Set([A, B, ACTOR]);
assert.deepEqual(resolveMentionRecipients({ ids: [A, ACTOR, A.toUpperCase(), B], actorId: ACTOR, allowedIds: staff }), [A, B]);
assert.deepEqual(resolveMentionRecipients({ ids: ["44444444-4444-4444-8444-444444444444"], actorId: ACTOR, allowedIds: staff }), [], "non-staff (e.g. client) dropped");
assert.equal(MAX_DM_RECIPIENTS, 10);

// Mentions: no mention → nothing to DM.
assert.deepEqual(extractMentionIds("<p>no mention here</p>"), []);
assert.deepEqual(extractMentionIds(`<p><span data-id="${A}" data-type="mention">@A</span></p>`), [A]);

// One label map with the 8 statuses.
assert.equal(Object.keys(TASK_STATUS_LABEL).length, 8);
console.log("460 cliq-dm: all checks pass");
