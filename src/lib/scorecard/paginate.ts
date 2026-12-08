// Task 519 — shared read helpers for the scorecard loaders: 1000-row pagination (PostgREST truncates silently) and
// "migration not applied" detection. Server-side only (the loaders call it with adminClient).

/** Thrown by a loader read when a table or column from a not-yet-applied migration is missing; the loader turns it into { unavailable }. */
export class MeasureUnavailable extends Error {}

const MISSING = new Set(["42P01", "42703", "PGRST205", "PGRST204"]);
const PAGE = 1000;
type DbError = { code?: string; message: string };

export function raise(error: DbError, what: string): never {
  if (error.code && MISSING.has(error.code)) throw new MeasureUnavailable(`${what}: ${error.message}`);
  throw new Error(`${what}: ${error.message}`);
}

/** Loops `.range(from, from + 999)` until a short page. */
export async function fetchAll<T>(
  what: string,
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: DbError | null }>,
): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) raise(error, what);
    if (!data?.length) break;
    all.push(...data);
    if (data.length < PAGE) break;
  }
  return all;
}

/** Same, for `.in("col", ids)` filters: ids are chunked (URL length) and every chunk is paginated. */
export async function fetchByIds<T>(
  what: string,
  ids: readonly string[],
  build: (chunk: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: DbError | null }>,
  size = 150,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += size) {
    const chunk = ids.slice(i, i + size);
    out.push(...(await fetchAll<T>(what, (from, to) => build(chunk, from, to))));
  }
  return out;
}

/** Runs a loader body; a missing table/column anywhere inside becomes { unavailable: true }. */
export async function guardUnavailable<R>(run: () => Promise<R>): Promise<R | { unavailable: true; reason: string }> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof MeasureUnavailable) return { unavailable: true, reason: e.message };
    throw e;
  }
}
