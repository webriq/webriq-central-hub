// "Dannea M" not "Dannea Mendoza": first word in full, initial of the LAST word ("Bert van den Boer" -> "Bert B").
export function shortUploaderName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] ?? "";
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}`;
}

// "by Dannea M", or "by Unknown" when no uploader is recorded (null, deleted user, Zoho import,
// pre-migration-096 row).
export function uploaderByLabel(fullName: string | null | undefined): string {
  const short = fullName ? shortUploaderName(fullName) : "";
  return `by ${short || "Unknown"}`;
}
