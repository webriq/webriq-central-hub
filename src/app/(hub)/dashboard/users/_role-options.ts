// Shared by the Users page, its rows and the invite modal. Lives outside page.tsx because a Next.js
// page file may only export page fields — exporting ROLE_OPTIONS from it fails the production build.

export type ProfileRole = "admin" | "super_admin" | "hr" | "pm" | "developer" | "client";
export type SelectRole  = ProfileRole | "other" | "";

export interface HubUser {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  role: string | null;              // hub_users.role — display string, null = unassigned
  profile_role: ProfileRole | null; // profiles.role — auth enum
  full_name: string | null;
  avatar_url: string | null;
  status: string;
  is_invited: boolean;
  joined_at: string | null;
  external_id: string | null;
  created_at: string;
  otp_locked_until: string | null;
  department_id: string | null;
  department_name: string | null;
}

export const ROLE_OPTIONS: { value: SelectRole; label: string }[] = [
  { value: "super_admin", label: "Super Admin" },
  { value: "admin",       label: "Admin" },
  { value: "hr",          label: "HR" },
  { value: "pm",          label: "PM" },
  { value: "developer",   label: "Developer" },
  { value: "client",      label: "Client" },
  { value: "other",       label: "Other" },
];
