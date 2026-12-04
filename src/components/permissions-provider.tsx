"use client";

import { createContext, useContext } from "react";
import { defaultPermissions, type Permissions } from "@/lib/permissions/can";

// Task 508 — role permissions loaded once in the (hub) layout, keyed by role: the user's own role,
// plus "pm" for a Test User (who acts as pm on test projects, task 476 D4). Client Components pass
// usePermissions(currentUserRole) to getTaskEditPermission() / getTicketEditPermission() so the UI
// matches what the API routes enforce. A role not loaded falls back to the catalog defaults — the
// UI only; the API routes load their own.
const PermissionsContext = createContext<Record<string, Permissions>>({});

export function PermissionsProvider({ value, children }: { value: Record<string, Permissions>; children: React.ReactNode }) {
  return <PermissionsContext.Provider value={value}>{children}</PermissionsContext.Provider>;
}

export function usePermissions(role: string | null | undefined): Permissions {
  const byRole = useContext(PermissionsContext);
  return (role && byRole[role]) || defaultPermissions(role);
}
