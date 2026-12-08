import assert from "node:assert/strict";
import { ACCEPTANCE_REQUIRED_TEXT, DATE_CHANGE_REQUIRED_TEXT, readableStatusError } from "./status-errors";
import { ACCEPTANCE_OUTCOME_REQUIRED, mustGiveOutcome } from "./acceptance";
import { DATE_CHANGE_REASON_REQUIRED } from "./deadline";

assert.equal(readableStatusError("acceptance_required"), ACCEPTANCE_REQUIRED_TEXT);
assert.equal(readableStatusError("date_change_required"), DATE_CHANGE_REQUIRED_TEXT);
assert.ok(ACCEPTANCE_REQUIRED_TEXT.startsWith("Record the client's answer"));
assert.ok(DATE_CHANGE_REQUIRED_TEXT.startsWith("A reason is required"));
assert.equal(readableStatusError("Not permitted to set this status", "Couldn't change the status."), "Couldn't change the status. Not permitted to set this status");
assert.equal(readableStatusError(null), "Couldn't save the change.");
// Task 584: both switches are on, and only a PM / admin is asked for the outcome.
assert.equal(ACCEPTANCE_OUTCOME_REQUIRED, true);
assert.equal(DATE_CHANGE_REASON_REQUIRED, true);
assert.equal(mustGiveOutcome("pm"), true);
assert.equal(mustGiveOutcome("admin"), true);
assert.equal(mustGiveOutcome("developer"), false);
console.log("status-errors: all checks passed");
