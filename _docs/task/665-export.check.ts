// Task 665 — pure checks for the Tasks / Tickets export helpers. Run: npx tsx _docs/task/665-export.check.ts
import assert from "node:assert/strict";
import { createdBounds, exportFileName, parseCreatedParams, parseOffset } from "../../src/lib/exports/created-range";
import { csvCell, guardFormula, toCsv } from "../../src/lib/exports/csv";
import {
  TASK_EXPORT_COLUMNS, TICKET_EXPORT_COLUMNS, formatTimestamp, priorityLabel, taskStatusLabel, ticketStatusLabel, toMatrix,
  type TaskExportRow, type TicketExportRow,
} from "../../src/lib/exports/columns";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const local = (y: number, m: number, d: number) => new Date(y, m, d).toISOString();

check("createdBounds: null = any time", () => assert.deepEqual(createdBounds(null), {}));
check("createdBounds: day → [midnight, next midnight)", () =>
  assert.deepEqual(createdBounds({ mode: "day", date: new Date(2026, 10, 5, 15, 30) }), { from: local(2026, 10, 5), to: local(2026, 10, 6) }));
check("createdBounds: week is Mon–Sun, end exclusive", () =>
  // 2026-11-05 is a Thursday → Mon 2 … Sun 8, exclusive end Mon 9.
  assert.deepEqual(createdBounds({ mode: "week", date: new Date(2026, 10, 5) }), { from: local(2026, 10, 2), to: local(2026, 10, 9) }));
check("createdBounds: month rolls over the year", () =>
  assert.deepEqual(createdBounds({ mode: "month", year: 2026, month: 11 }), { from: local(2026, 11, 1), to: local(2027, 0, 1) }));
check("createdBounds: range is inclusive of the last day", () =>
  assert.deepEqual(createdBounds({ mode: "range", from: new Date(2026, 1, 27), to: new Date(2026, 2, 1) }), { from: local(2026, 1, 27), to: local(2026, 2, 2) }));

check("parseCreatedParams: both optional", () => assert.deepEqual(parseCreatedParams(new URLSearchParams()), { from: null, to: null }));
check("parseCreatedParams: normalises ISO", () =>
  assert.deepEqual(parseCreatedParams(new URLSearchParams({ created_from: "2026-10-31T16:00:00.000Z", created_to: "2026-11-30T16:00:00Z" })), {
    from: "2026-10-31T16:00:00.000Z", to: "2026-11-30T16:00:00.000Z",
  }));
check("parseCreatedParams: junk is an error", () => {
  assert.ok("error" in parseCreatedParams(new URLSearchParams({ created_from: "yesterday-ish" })));
  assert.ok("error" in parseCreatedParams(new URLSearchParams({ created_to: "2026-13-45" })));
});

check("parseOffset", () => {
  assert.equal(parseOffset(null), 0);
  assert.equal(parseOffset(""), 0);
  assert.equal(parseOffset("2000"), 2000);
  assert.equal(parseOffset("-1"), null);
  assert.equal(parseOffset("1e3"), null);
  assert.equal(parseOffset("abc"), null);
});

check("exportFileName", () => {
  const today = new Date(2026, 11, 17);
  assert.equal(exportFileName("tasks", { mode: "month", year: 2026, month: 10 }, "csv", today), "webriq-tasks_2026-11-01_to_2026-11-30.csv");
  assert.equal(exportFileName("tickets", { mode: "day", date: new Date(2026, 11, 3) }, "xlsx", today), "webriq-tickets_2026-12-03.xlsx");
  assert.equal(exportFileName("tickets", null, "xlsx", today), "webriq-tickets_all-time_2026-12-17.xlsx");
});

check("csv: quoting of comma, quote, newline", () => {
  assert.equal(csvCell("plain"), "plain");
  assert.equal(csvCell("a,b"), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell("line1\nline2"), '"line1\nline2"');
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(2.5), "2.5");
  assert.equal(csvCell(-3), "-3", "a negative number is not a formula");
});
check("csv: formula guard for = + - @ tab CR", () => {
  for (const s of ["=SUM(A1)", "+1", "-cmd", "@x", "\tx", "\rx"]) assert.equal(guardFormula(s).startsWith("'"), true, JSON.stringify(s));
  assert.equal(guardFormula("Normal title"), "Normal title");
  assert.equal(csvCell("=HYPERLINK(\"x\")"), `"'=HYPERLINK(""x"")"`);
});
check("csv: BOM + CRLF", () => {
  const text = toCsv(["A", "B"], [["1", null], [2, "x,y"]]);
  assert.equal(text, '﻿A,B\r\n1,\r\n2,"x,y"\r\n');
});

check("labels fall back to the raw value", () => {
  assert.equal(taskStatusLabel("ready_for_qa"), "Ready for QA/QC");
  assert.equal(taskStatusLabel("In Progress"), "In Progress");
  assert.equal(ticketStatusLabel("post_live_qa"), "Post-live QA/QC");
  assert.equal(ticketStatusLabel("weird"), "weird");
  assert.equal(priorityLabel("critical"), "Critical");
  assert.equal(priorityLabel("HIGH"), "High");
  assert.equal(priorityLabel(null), null);
});

check("formatTimestamp: local YYYY-MM-DD HH:mm", () => {
  assert.equal(formatTimestamp(new Date(2026, 0, 2, 3, 4).toISOString()), "2026-01-02 03:04");
  assert.equal(formatTimestamp(null), null);
  assert.equal(formatTimestamp("nope"), null);
});

const task: TaskExportRow = {
  id: "t1", displayId: "T-12", title: "Fix login", projectName: "Acme", customerId: "WRQ-CLIENT-0001", status: "open", priority: "high",
  assigneeNames: ["Ana", "Ben"], startDate: null, dueDate: "2026-12-20", estimateHours: 3, hoursLogged: 1.234, completedOn: null,
  createdAt: new Date(2026, 11, 1, 9, 0).toISOString(), updatedAt: null, link: "https://hub/x",
};
check("task matrix: header order + values", () => {
  const { header, body } = toMatrix([task, { ...task, assigneeNames: [] }], TASK_EXPORT_COLUMNS);
  assert.deepEqual(header, [
    "Task ID", "Title", "Project", "Customer ID", "Status", "Priority", "Assignees", "Start date", "Due date", "Estimate (h)",
    "Hours logged", "Completed on", "Created at", "Updated at", "Link",
  ]);
  assert.deepEqual(body[0], ["T-12", "Fix login", "Acme", "WRQ-CLIENT-0001", "Open", "High", "Ana; Ben", null, "2026-12-20", 3, 1.23, null, "2026-12-01 09:00", null, "https://hub/x"]);
  assert.equal(body[1][6], "", "no assignees → empty cell");
});

const ticket: TicketExportRow = {
  id: "k1", displayId: "TK-3", title: "Broken form", projectName: null, customerId: null, origin: "desk", deskTicketId: "1042",
  status: "closed", severity: "Major", assigneeNames: [], dueDate: "2026-12-05", dueTime: "17:30:00", respondedAt: null, hoursLogged: 0,
  createdAt: new Date(2026, 11, 1, 9, 0).toISOString(), updatedAt: null, link: null,
};
check("ticket matrix: origin, due date + time", () => {
  const { header, body } = toMatrix([ticket, { ...ticket, origin: "manual", dueTime: null }], TICKET_EXPORT_COLUMNS);
  assert.equal(header.length, 15);
  assert.equal(body[0][4], "Desk email");
  assert.equal(body[0][6], "Closed");
  assert.equal(body[0][9], "2026-12-05 17:30");
  assert.equal(body[1][4], "Manual");
  assert.equal(body[1][9], "2026-12-05");
});

console.log(`\n${passed} checks passed`);
