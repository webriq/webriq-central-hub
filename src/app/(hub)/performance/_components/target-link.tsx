"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { KeyboardEvent, ReactNode } from "react";
import { isPerformanceTargetLive } from "../../_components/performance-nav";

type Target = Parameters<typeof isPerformanceTargetLive>[0];

/** A link to another Team Performance page while that page exists, otherwise its children as plain text (no dead links). */
export function TargetLink({ target, href, className, idleClassName, ariaLabel, children }: { target: Target; href: string; className?: string; idleClassName?: string; ariaLabel?: string; children: ReactNode }) {
  const router = useRouter();
  if (!isPerformanceTargetLive(target)) return <span className={idleClassName ?? className}>{children}</span>;
  // A native link opens on Enter; Space is added so a row or tile behaves like a button (task 521 requirement 7).
  const onKeyDown = (e: KeyboardEvent<HTMLAnchorElement>) => {
    if (e.key === " ") { e.preventDefault(); router.push(href); }
  };
  return <Link href={href} aria-label={ariaLabel} className={className} onKeyDown={onKeyDown}>{children}</Link>;
}
