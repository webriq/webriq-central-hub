// Task 408 — migration 197 (wiki working copy) is "written, not applied". Every call that needs
// it must degrade to the pre-408 behaviour (Save writes live) instead of failing, so each route
// uses this to recognise "the new function / column / table doesn't exist yet".
// 42883 undefined function, 42703 undefined column, 42P01 undefined table; PGRST202/204/205 are
// PostgREST's schema-cache equivalents for a function / column / table it doesn't know.
const MISSING_SCHEMA_CODES = new Set(["42883", "42703", "42P01", "PGRST202", "PGRST204", "PGRST205"]);

export function isWorkingCopySchemaMissing(error: { code?: string } | null | undefined): boolean {
  return !!error?.code && MISSING_SCHEMA_CODES.has(error.code);
}
