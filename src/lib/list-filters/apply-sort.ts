import type { ListSort, ListSortKey } from "./sort";

// Task 589 — server-side ordering for the `?sort=` header sorts (Quick Links › Tasks, Desk › Tickets).
// Primary column(s) nulls last in both directions, then created_at DESC, then id ASC so equal ranks
// never repeat or skip rows across pages.

/** Per page: the DB column(s) each sort key orders by. A to-one embed is written `projects(name)`.
 *  `created` needs no entry: created_at is always the tie-break, and `created_asc` just flips it. */
export type SortColumns = Partial<Record<ListSortKey, readonly string[]>>;

type OrderOptions = { ascending?: boolean; nullsFirst?: boolean };
type Orderable<Q> = { order: (column: string, options?: OrderOptions) => Q };

export function orderBySpec<Q extends Orderable<Q>>(query: Q, sort: ListSort | null, columns: SortColumns): Q {
  let q = query;
  const primary = sort ? columns[sort.key] : undefined;
  if (sort && primary && sort.key !== "created") {
    // `projects(name)` with no `referencedTable` orders the PARENT rows by the to-one embed (PostgREST v11+);
    // `referencedTable` would instead order the embedded rows.
    for (const col of primary) q = q.order(col, { ascending: sort.dir === "asc", nullsFirst: false });
  }
  const createdAsc = sort?.key === "created" && sort.dir === "asc";
  return q.order("created_at", { ascending: createdAsc }).order("id", { ascending: true });
}

// Migration 242 (written, not applied) adds the `*_rank` columns. Until then a rank sort fails with Postgres
// 42703 (undefined_column); re-run with the default order so the page degrades instead of erroring. The message
// test keeps this apart from `excludingChecklist()`'s own 42703 retry, which looks for `kind`.
type QueryResult = { error: { code?: string; message?: string } | null };

export async function withRankFallback<R extends QueryResult>(
  sort: ListSort | null,
  run: (sort: ListSort | null) => PromiseLike<R>,
): Promise<R> {
  const res = await run(sort);
  if (sort && isMissingRank(res.error)) {
    console.warn(`[list-sort] ${sort.key} sort unavailable (migration 242 not applied?), using default order: ${res.error?.message}`);
    return run(null);
  }
  return res;
}

export function isMissingRank(error: QueryResult["error"]): boolean {
  return error?.code === "42703" && /_rank\b/.test(error.message ?? "");
}
