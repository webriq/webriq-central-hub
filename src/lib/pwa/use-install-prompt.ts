"use client";

import { useCallback, useSyncExternalStore } from "react";

// Task 545 — "Install the Hub" hint. `mode` is what the hint should show:
//   "android" — Chrome-class browser fired `beforeinstallprompt`; `install()` opens the native prompt.
//   "ios"     — Safari on iPhone/iPad has no install event; the hint tells the user to use Share.
//   "none"    — nothing: desktop, already installed, dismissed on this device, or no way to install.
// Browser state is read through useSyncExternalStore with a "none" server snapshot, so the server
// render and first client render match (no hydration mismatch).
export type InstallMode = "none" | "android" | "ios";

const DISMISS_KEY = "hub-install-hint-dismissed";

// Chrome's install event, not in lib.dom.
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

// Module-level capture. Chrome fires `beforeinstallprompt` once per page load, often before React has
// hydrated and mounted the sidebar, so a listener attached in an effect would miss it on a real phone.
// This runs when the module is evaluated (before hydration), keeps the event, and tells any mounted
// hook through the subscriber set.
let pending: BeforeInstallPromptEvent | null = null;
const subscribers = new Set<() => void>();
const notify = () => subscribers.forEach((fn) => fn());
// Set by dismiss() so the hint hides at once; the stored flag covers later page loads.
let dismissedNow = false;

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    pending = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    pending = null;
    notify();
  });
}

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

function isInstalled(): boolean {
  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone || iosStandalone;
}

// Phone / tablet sized or touch-first. Keeps desktop Chrome (which also fires the install event) clean.
function isTouchOrSmall(): boolean {
  return window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 1024;
}

// Safari on iPhone / iPad (iPadOS reports a Mac UA, so also check touch points). Chrome, Firefox
// and Edge on iOS can't add to the home screen from their own menus the same way, so they are excluded.
function isIosSafari(): boolean {
  const ua = navigator.userAgent;
  const iosDevice = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const otherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  return iosDevice && !otherBrowser;
}

function subscribe(fn: () => void): () => void {
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
}

// The snapshot is a primitive, so useSyncExternalStore sees a stable value between changes. The server
// snapshot is "none", so the server render and the first client render match (no hydration mismatch).
function getMode(): InstallMode {
  if (dismissedNow || isInstalled() || readDismissed() || !isTouchOrSmall()) return "none";
  if (pending) return "android";
  return isIosSafari() ? "ios" : "none";
}

export function useInstallPrompt(): { mode: InstallMode; install: () => Promise<void>; dismiss: () => void } {
  const mode = useSyncExternalStore(subscribe, getMode, () => "none" as InstallMode);

  const install = useCallback(async () => {
    const event = pending;
    if (!event) return;
    try {
      await event.prompt();
      await event.userChoice;
    } catch {
      // The prompt can only be used once and may throw if already consumed; hide either way.
    }
    pending = null;
    notify();
  }, []);

  const dismiss = useCallback(() => {
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Private mode / blocked storage: the hint just comes back next load.
    }
    dismissedNow = true;
    pending = null;
    notify();
  }, []);

  return { mode, install, dismiss };
}
