// Task 508 — module-level store behind the hub-wide online/offline status. One Realtime Presence
// channel feeds it (see presence-provider.tsx); components read it through `useOnlineStatus`, a
// `useSyncExternalStore` selector that returns a primitive, so an avatar re-renders only when its
// own user's status changes, not on every presence sync.

export type PresenceConnection = "connecting" | "live" | "unavailable";
// "unknown" = we can't tell (Realtime down or still connecting). Never shown as "offline".
export type OnlineStatus = "online" | "offline" | "unknown";

type Snapshot = {
  connection: PresenceConnection;
  online: ReadonlySet<string>;
  selfId: string | null;
};

const EMPTY: ReadonlySet<string> = new Set();
let snapshot: Snapshot = { connection: "connecting", online: EMPTY, selfId: null };
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export function subscribePresence(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setPresenceConnection(connection: PresenceConnection) {
  if (snapshot.connection === connection) return;
  snapshot = { ...snapshot, connection };
  emit();
}

export function setPresenceOnline(online: ReadonlySet<string>) {
  snapshot = { ...snapshot, online };
  emit();
}

export function setPresenceSelf(selfId: string | null) {
  if (snapshot.selfId === selfId) return;
  snapshot = { ...snapshot, selfId };
  emit();
}

export function resetPresence() {
  snapshot = { connection: "connecting", online: EMPTY, selfId: null };
  emit();
}

export function selectStatus(userId: string | null | undefined): OnlineStatus {
  if (!userId || snapshot.connection !== "live") return "unknown";
  // The viewer is online by definition while connected, even before their own track() round-trips.
  if (userId === snapshot.selfId) return "online";
  return snapshot.online.has(userId) ? "online" : "offline";
}

export function selectSelfId(): string | null {
  return snapshot.selfId;
}
