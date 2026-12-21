// Task 665 — export row shapes (what `/api/v2/exports/{tasks,tickets}` returns, raw ISO timestamps) and the column lists both
// the CSV and Excel files are built from. Pure; timestamps are formatted in the runtime's local time (the browser's).
import { TASK_STATUS_LABEL } from "@/lib/tasks/status-labels";
import { STATUS_FILTER_OPTIONS } from "@/lib/tickets/status-filter";
import type { CellValue } from "./csv";

export type TaskExportRow = {
  id: string;
  displayId: string | null;
  title: string;
  projectName: string | null;
  customerId: string | null;
  status: string;
  priority: string | null;
  assigneeNames: string[];
  startDate: string | null;
  dueDate: string | null;
  estimateHours: number | null;
  hoursLogged: number;
  completedOn: string | null;
  createdAt: string;
  updatedAt: string | null;
  link: string | null;
};

export type TicketExportRow = {
  id: string;
  displayId: string | null;
  title: string;
  projectName: string | null;
  customerId: string | null;
  origin: "desk" | "manual";
  deskTicketId: string | null;
  status: string;
  severity: string | null;
  assigneeNames: string[];
  dueDate: string | null;
  dueTime: string | null;
  respondedAt: string | null;
  hoursLogged: number;
  createdAt: string;
  updatedAt: string | null;
  link: string | null;
};

/** One page of an export: `nextOffset` null = last page; `tooMany` = over `EXPORT_ROW_CAP`, no rows sent. */
export type ExportPage<R> = { rows: R[]; total: number; nextOffset: number | null; tooMany?: boolean };

export type ExportColumn<R> = { header: string; value: (row: R) => CellValue };

const pad = (n: number) => String(n).padStart(2, "0");

/** ISO timestamp → `YYYY-MM-DD HH:mm` in local time; null/invalid → null. */
export function formatTimestamp(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const hours = (h: number | null) => (h === null ? null : Math.round(h * 100) / 100);
const names = (list: string[]) => list.join("; ");

// Legacy Zoho spellings ("In Progress", "Closed") and unknown values fall back to the stored text, never blank.
const TICKET_STATUS_LABEL: Record<string, string> = Object.fromEntries(STATUS_FILTER_OPTIONS.map((o) => [o.value, o.label]));
export function taskStatusLabel(status: string): string {
  return (TASK_STATUS_LABEL as Record<string, string>)[status] ?? status;
}
export function ticketStatusLabel(status: string): string {
  return TICKET_STATUS_LABEL[status] ?? status;
}

const PRIORITY_LABEL: Record<string, string> = { critical: "Critical", high: "High", normal: "Normal", low: "Low", none: "None" };
export function priorityLabel(priority: string | null): string | null {
  if (!priority) return null;
  return PRIORITY_LABEL[priority.toLowerCase()] ?? priority;
}

export const TASK_EXPORT_COLUMNS: ExportColumn<TaskExportRow>[] = [
  { header: "Task ID", value: (r) => r.displayId },
  { header: "Title", value: (r) => r.title },
  { header: "Project", value: (r) => r.projectName },
  { header: "Customer ID", value: (r) => r.customerId },
  { header: "Status", value: (r) => taskStatusLabel(r.status) },
  { header: "Priority", value: (r) => priorityLabel(r.priority) },
  { header: "Assignees", value: (r) => names(r.assigneeNames) },
  { header: "Start date", value: (r) => r.startDate },
  { header: "Due date", value: (r) => r.dueDate },
  { header: "Estimate (h)", value: (r) => hours(r.estimateHours) },
  { header: "Hours logged", value: (r) => hours(r.hoursLogged) },
  { header: "Completed on", value: (r) => formatTimestamp(r.completedOn) },
  { header: "Created at", value: (r) => formatTimestamp(r.createdAt) },
  { header: "Updated at", value: (r) => formatTimestamp(r.updatedAt) },
  { header: "Link", value: (r) => r.link },
];

export const TICKET_EXPORT_COLUMNS: ExportColumn<TicketExportRow>[] = [
  { header: "Ticket ID", value: (r) => r.displayId },
  { header: "Title", value: (r) => r.title },
  { header: "Project", value: (r) => r.projectName },
  { header: "Customer ID", value: (r) => r.customerId },
  { header: "Origin", value: (r) => (r.origin === "desk" ? "Desk email" : "Manual") },
  { header: "Desk ticket #", value: (r) => r.deskTicketId },
  { header: "Status", value: (r) => ticketStatusLabel(r.status) },
  { header: "Severity", value: (r) => r.severity },
  { header: "Assignees", value: (r) => names(r.assigneeNames) },
  { header: "Due date", value: (r) => (r.dueDate ? (r.dueTime ? `${r.dueDate} ${r.dueTime.slice(0, 5)}` : r.dueDate) : null) },
  { header: "Responded at", value: (r) => formatTimestamp(r.respondedAt) },
  { header: "Hours logged", value: (r) => hours(r.hoursLogged) },
  { header: "Created at", value: (r) => formatTimestamp(r.createdAt) },
  { header: "Updated at", value: (r) => formatTimestamp(r.updatedAt) },
  { header: "Link", value: (r) => r.link },
];

export function toMatrix<R>(rows: R[], columns: ExportColumn<R>[]): { header: string[]; body: CellValue[][] } {
  return { header: columns.map((c) => c.header), body: rows.map((r) => columns.map((c) => c.value(r))) };
}
