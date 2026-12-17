// Task 665 — CSV text for the Tasks / Tickets exports (pure). RFC 4180 quoting, CRLF line endings, a UTF-8 BOM so Excel reads
// accented names correctly, and a formula-injection guard: titles come from customer emails, so a text cell starting with
// `=`, `+`, `-`, `@`, tab or CR gets a leading `'` and opens as text, never as a formula.

export type CellValue = string | number | null;

const FORMULA_START = /^[=+\-@\t\r]/;

/** Text cells starting with a formula trigger get a leading `'`. Numbers are left as numbers (a negative is not a formula). */
export function guardFormula(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

export function csvCell(value: CellValue): string {
  if (value === null) return "";
  const text = typeof value === "number" ? String(value) : guardFormula(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header: string[], rows: CellValue[][]): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}
