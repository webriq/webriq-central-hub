"use client";

import { useSyncExternalStore } from "react";
import {
  selectSelfId,
  selectStatus,
  subscribePresence,
  type OnlineStatus,
} from "./presence-store";

// Primitive-returning selectors: React compares the string, so only a status flip re-renders.
export function useOnlineStatus(userId: string | null | undefined): OnlineStatus {
  return useSyncExternalStore(
    subscribePresence,
    () => selectStatus(userId),
    () => "unknown"
  );
}

export function useSelfOnlineStatus(): OnlineStatus {
  return useSyncExternalStore(
    subscribePresence,
    () => selectStatus(selectSelfId()),
    () => "unknown"
  );
}
