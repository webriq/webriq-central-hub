"use client";

import { useSyncExternalStore, useCallback } from "react";
import { DEFAULT_CLASSIFICATION_TAB, isClassificationTabId, isProjectsTabId, type ClassificationTabId, type ProjectsTabId } from "./_classification-tabs";

// localStorage-backed "last visited Projects tab" — modeled on src/hooks/use-pm-settings.ts's
// module-level cache + useSyncExternalStore pattern (task 276). Bare `/projects` lands on it.
// Storage key intentionally kept as "projects-v2-tab-order": an unrecognized stored value (an old
// `{ order: [...] }`, a pre-361 `"v2"`) simply falls back to the default.
//
// Task 534 — also remembers the last *classification* separately (`lastProductTab`), so the
// sidebar's "By product" link returns to it even after a visit to the By customer view
// (`lastTab = "customers"`).

export type { ProjectsTabId };

const STORAGE_KEY = "projects-v2-tab-order";

type LastTabs = { lastTab: ProjectsTabId; lastProductTab: ClassificationTabId };
const DEFAULT_STATE: LastTabs = { lastTab: DEFAULT_CLASSIFICATION_TAB, lastProductTab: DEFAULT_CLASSIFICATION_TAB };

function readState(): LastTabs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw);
    const lastTab = isProjectsTabId(parsed?.lastTab) ? parsed.lastTab : DEFAULT_STATE.lastTab;
    const lastProductTab = isClassificationTabId(parsed?.lastProductTab)
      ? parsed.lastProductTab
      : isClassificationTabId(lastTab) ? lastTab : DEFAULT_STATE.lastProductTab;
    return { lastTab, lastProductTab };
  } catch {
    return DEFAULT_STATE;
  }
}

// Module-level store — browser-only (this file is "use client")
let _cache: LastTabs | null = null;
let _listeners: (() => void)[] = [];

function getSnapshot(): LastTabs {
  if (_cache === null) _cache = readState();
  return _cache;
}

function getServerSnapshot(): LastTabs {
  return DEFAULT_STATE;
}

function subscribe(listener: () => void): () => void {
  _listeners = [..._listeners, listener];
  return () => { _listeners = _listeners.filter((l) => l !== listener); };
}

export function useLastTab() {
  const { lastTab, lastProductTab } = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setLastTab = useCallback((tab: ProjectsTabId) => {
    const current = getSnapshot();
    if (tab === current.lastTab) return;
    _cache = { lastTab: tab, lastProductTab: isClassificationTabId(tab) ? tab : current.lastProductTab };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(_cache));
    _listeners.forEach((l) => l());
  }, []);

  return { lastTab, lastProductTab, setLastTab };
}
