"use client";

import { useCallback, useEffect, useState } from "react";

// Task 526 — one GET with loading / error state, refetched when `url` changes or `reload()` is called. The last good data stays on screen while
// a refetch runs. `loading` is derived (the result is for a different key than the one asked for), so no state is set synchronously in the effect.
export function usePerformanceFetch<T>(url: string): { data: T | null; loading: boolean; error: string | null; reload: () => void } {
  const [tick, setTick] = useState(0);
  const key = `${url}#${tick}`;
  const [result, setResult] = useState<{ key: string; data: T | null; error: string | null }>({ key: "", data: null, error: null });
  useEffect(() => {
    let live = true;
    fetch(url, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 403 ? "You don't have access to this page." : "Could not load this page. Try again.");
        return (await r.json()) as T;
      })
      .then((d) => { if (live) setResult({ key, data: d, error: null }); })
      .catch((e: unknown) => { if (live) setResult((prev) => ({ key, data: prev.data, error: e instanceof Error ? e.message : "Could not load this page." })); });
    return () => { live = false; };
  }, [url, key]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data: result.data, loading: result.key !== key, error: result.error, reload };
}
