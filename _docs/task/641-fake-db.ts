// Task 641 — an in-memory stand-in for adminClient used by 641-due-today.check.ts (no database). Supports the calls the reminder, its data loader and the shared
// scorecard loaders make: select (with head count), insert, update (compare-and-set), eq, neq, is, in, not, gte, lte, or, order, limit, range, maybeSingle.
export type Row = Record<string, unknown>;
export const tables: Record<string, Row[]> = {};
export const errors: Record<string, { code?: string; message: string }> = {};
export const log: string[] = [];

const iso = (x: string) => /^\d{4}-\d{2}-\d{2}T/.test(x);
function cmp(a: unknown, op: string, v: string): boolean {
  const s = a == null ? null : String(a);
  if (op === "is") return v === "null" ? s === null : false;
  if (op === "neq") return s !== v;
  if (s == null) return false;
  if (iso(s) && iso(v)) { const x = Date.parse(s), y = Date.parse(v); return op === "gte" ? x >= y : op === "lte" ? x <= y : false; }
  return op === "gte" ? s >= v : op === "lte" ? s <= v : false;
}

function builder(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let lo = 0, hi = Infinity, limit = Infinity, head = false, one = false, wantRows = false;
  let mode: "select" | "update" | "insert" = "select";
  let patch: Row = {};
  let inserted: Row[] = [];
  const b: Record<string, unknown> = {};
  const self = () => b;
  Object.assign(b, {
    select: (_c?: string, o?: { head?: boolean }) => { head = !!o?.head; wantRows = true; return self(); },
    insert: (v: Row | Row[]) => { mode = "insert"; inserted = Array.isArray(v) ? v : [v]; return self(); },
    update: (v: Row) => { mode = "update"; patch = v; return self(); },
    eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return self(); },
    neq: (c: string, v: unknown) => { filters.push((r) => cmp(r[c], "neq", String(v))); return self(); },
    is: (c: string, v: null) => { filters.push((r) => (r[c] ?? null) === v); return self(); },
    in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return self(); },
    not: (c: string, op: string, list: string) => {
      if (op === "in") { const vals = list.slice(1, -1).split(",").map((x) => x.replace(/"/g, "")); filters.push((r) => !vals.includes(String(r[c]))); }
      else filters.push((r) => !cmp(r[c], op, String(list)));
      return self();
    },
    gte: (c: string, v: string) => { filters.push((r) => cmp(r[c], "gte", v)); return self(); },
    lte: (c: string, v: string) => { filters.push((r) => cmp(r[c], "lte", v)); return self(); },
    or: (expr: string) => {
      const parts = expr.split(",").map((p) => { const [c, op, ...v] = p.split("."); return { c, op, v: v.join(".") }; });
      filters.push((r) => parts.some((p) => cmp(r[p.c], p.op, p.v)));
      return self();
    },
    order: () => self(),
    limit: (n: number) => { limit = n; return self(); },
    range: (a: number, z: number) => { lo = a; hi = z; return self(); },
    maybeSingle: () => { one = true; return self(); },
    then: (res: (v: unknown) => unknown) => {
      log.push(`${mode} ${table}`);
      if (errors[table]) return res({ data: null, error: errors[table], count: null });
      const all = (tables[table] ??= []);
      if (mode === "insert") { all.push(...inserted.map((r) => ({ ...r }))); return res({ data: null, error: null }); }
      const rows = all.filter((r) => filters.every((f) => f(r)));
      if (mode === "update") { for (const r of rows) Object.assign(r, patch); return res({ data: wantRows ? rows.map((r) => ({ ...r })) : null, error: null }); }
      if (limit === 0) return res({ data: [], error: null });
      if (head) return res({ data: null, error: null, count: rows.length });
      const page = rows.slice(lo, hi + 1).slice(0, limit).map((r) => ({ ...r }));
      return res({ data: one ? page[0] ?? null : page, error: null });
    },
  });
  return b;
}
export const fake = { from: (t: string) => builder(t) };
export const reset = () => { for (const k of Object.keys(tables)) delete tables[k]; for (const k of Object.keys(errors)) delete errors[k]; log.length = 0; };
