"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

// Task 638 (N5) — the phone row of Settings pills. The links are rendered by the Server Component (_settings-nav.tsx) and passed in as children, so without JavaScript
// they are plain links. This only scrolls the row itself, sideways, so the active pill is centred (the first and last sit at the ends: the browser clamps scrollLeft).
// It sets the row's own scrollLeft: the page never moves, nothing is focused, nothing animates (so reduced motion needs no special case). It runs again whenever the
// active section changes (a link, back/forward) and on the first render.
export function PillRow({ active, className, children }: { active: string; className: string; children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const row = ref.current;
    const pill = row?.querySelector<HTMLElement>('[aria-current="page"]')?.closest("li");
    if (!row || !pill) return;
    row.scrollLeft = pill.offsetLeft - (row.clientWidth - pill.offsetWidth) / 2;
  }, [active]);
  return <ul ref={ref} className={className}>{children}</ul>;
}
