"use client";

// Browser side of web push (task 662: extracted from push-permission-prompt.tsx so /profile can
// show the state and turn push on/off for this device). Call only from effects or event handlers.

export type PushStatus = "unsupported" | "denied" | "off" | "on";

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const output = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

const supported = () =>
  typeof window !== "undefined" && "Notification" in window && "serviceWorker" in navigator && !!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

// getRegistration() resolves at once; `serviceWorker.ready` never resolves when no worker is
// registered (dev: next-pwa is disabled), which left /profile stuck on "Checking…".
// shortcut: a visit before next-pwa has registered its worker reads as "unsupported"; reload fixes it.
const registration = () => navigator.serviceWorker.getRegistration();

export async function pushStatus(): Promise<PushStatus> {
  if (!supported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission !== "granted") return "off";
  const reg = await registration();
  if (!reg) return "unsupported";
  return (await reg.pushManager.getSubscription()) ? "on" : "off";
}

/** Asks for permission if needed, subscribes this browser and registers it with the Hub. Returns the new status. */
export async function subscribePush(): Promise<PushStatus> {
  if (!supported()) return "unsupported";
  const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (permission === "denied") return "denied";
  if (permission !== "granted") return "off";

  const reg = await registration();
  if (!reg) return "unsupported";
  const subscription = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!),
  });
  const sub = subscription.toJSON();
  const res = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: sub.endpoint, keys: sub.keys }),
  });
  if (!res.ok) throw new Error("Couldn't register this device for push.");
  return "on";
}

/** Unsubscribes this browser and removes its row on the Hub. Returns the new status. */
export async function unsubscribePush(): Promise<PushStatus> {
  if (!supported()) return "unsupported";
  const reg = await registration();
  const subscription = await reg?.pushManager.getSubscription();
  if (!subscription) return "off";
  const { endpoint } = subscription;
  await subscription.unsubscribe();
  const res = await fetch("/api/push/subscribe", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint }),
  });
  if (!res.ok) throw new Error("This browser stopped push, but the Hub couldn't forget it. Try again.");
  return "off";
}
