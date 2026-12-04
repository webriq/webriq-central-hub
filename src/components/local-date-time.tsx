"use client";

import { useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";

// Task 542 — dates rendered on the server (UTC on Vercel) and re-rendered in the viewer's time
// zone differ, which throws hydration error #418. The server and the hydration pass format in
// UTC (same text as the server HTML, same width), then the component re-renders in the viewer's
// local time once mounted. Output is identical to a plain `Intl.DateTimeFormat("en-US", …)`.

export const DATE_TIME_FULL: Intl.DateTimeFormatOptions = {
  day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
};
export const DATE_TIME_SHORT: Intl.DateTimeFormatOptions = {
  day: "2-digit", month: "short", hour: "numeric", minute: "2-digit",
};

const subscribe = () => () => {};

export function LocalDateTime({
  iso,
  options,
  fallback = "-",
  className,
  withTitle = false,
}: {
  iso: string | null;
  options: Intl.DateTimeFormatOptions;
  fallback?: string;
  className?: string;
  withTitle?: boolean;
}) {
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  if (!iso) return className ? <span className={cn(className)}>{fallback}</span> : <>{fallback}</>;
  const text = new Intl.DateTimeFormat("en-US", mounted ? options : { ...options, timeZone: "UTC" }).format(new Date(iso));
  if (!className && !withTitle) return <>{text}</>;
  return <span className={cn(className)} title={withTitle ? text : undefined}>{text}</span>;
}
