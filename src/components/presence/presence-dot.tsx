"use client";

import { cn } from "@/lib/utils";
import { useOnlineStatus } from "./use-online-status";

const SIZE = { sm: "h-2 w-2", md: "h-2.5 w-2.5" } as const;

// Task 508 — status dot for an avatar. Colour is never the only signal: online is a FILLED green
// dot, offline is a HOLLOW grey ring, and both carry role="img" + aria-label + title. When Realtime is
// down the status is "unknown" and nothing is drawn (we never claim "offline" without knowing).
// Position it inside a `relative` wrapper that is NOT aria-hidden, or the label is hidden too.
export function PresenceDot({
  userId,
  size = "md",
  className,
}: {
  userId: string | null | undefined;
  size?: keyof typeof SIZE;
  className?: string;
}) {
  const status = useOnlineStatus(userId);
  if (status === "unknown") return null;
  const label = status === "online" ? "Online" : "Offline";
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        "absolute -bottom-px -right-px rounded-full ring-2 ring-white",
        SIZE[size],
        status === "online" ? "bg-[#177E48]" : "border-[1.5px] border-[#8A94AE] bg-white",
        className
      )}
    />
  );
}
