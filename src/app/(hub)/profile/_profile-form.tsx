"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, Loader2, Lock, Trash2 } from "lucide-react";
import { btn, fieldClass, labelClass } from "@/app/(hub)/hr/_components/ui";

type Details = { mobile_phone: string | null; secondary_email: string | null; birthdate: string | null; address: string | null };

const card = "rounded-xl border border-[#E2E7F2] bg-white p-5";
const MAX_BYTES = 2 * 1024 * 1024;

function initials(name: string) {
  return name.split(" ").filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
}

async function send(method: string, url: string, body?: unknown): Promise<string | null> {
  const res = await fetch(url, body instanceof FormData ? { method, body } : { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.ok) return null;
  const j = await res.json().catch(() => null);
  return (j as { error?: string } | null)?.error ?? "Something went wrong. Try again.";
}

export function ProfileForm({ email, initialName, initialAvatarUrl, initialDetails, detailsAvailable }: {
  email: string;
  initialName: string;
  initialAvatarUrl: string | null;
  initialDetails: Details | null;
  detailsAvailable: boolean;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initialName);
  const [avatarUrl, setAvatarUrl] = useState(initialAvatarUrl);
  const [nameError, setNameError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"name" | "photo" | "details" | null>(null);
  const [details, setDetails] = useState({
    mobilePhone: initialDetails?.mobile_phone ?? "",
    secondaryEmail: initialDetails?.secondary_email ?? "",
    birthdate: initialDetails?.birthdate ?? "",
    address: initialDetails?.address ?? "",
  });
  const [detailsError, setDetailsError] = useState<string | null>(null);

  async function saveName() {
    if (name.trim().length < 2) return setNameError("Name needs at least 2 characters.");
    setBusy("name");
    const err = await send("PATCH", "/api/me/profile", { fullName: name });
    setBusy(null);
    setNameError(err);
    if (!err) { toast.success("Name saved"); router.refresh(); }
  }

  async function uploadPhoto(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_BYTES) return setPhotoError("That image is over 2 MB. Pick a smaller one.");
    const form = new FormData();
    form.append("file", file);
    setBusy("photo");
    const res = await fetch("/api/me/avatar", { method: "POST", body: form });
    const j = (await res.json().catch(() => null)) as { avatarUrl?: string; error?: string } | null;
    setBusy(null);
    if (fileRef.current) fileRef.current.value = "";
    if (!res.ok) return setPhotoError(j?.error ?? "Upload failed. Try again.");
    setPhotoError(null);
    setAvatarUrl(j?.avatarUrl ?? null);
    toast.success("Photo updated");
    router.refresh();
  }

  async function removePhoto() {
    setBusy("photo");
    const err = await send("DELETE", "/api/me/avatar");
    setBusy(null);
    setPhotoError(err);
    if (!err) { setAvatarUrl(null); toast.success("Photo removed"); router.refresh(); }
  }

  async function saveDetails() {
    setBusy("details");
    const err = await send("PATCH", "/api/me/profile", details);
    setBusy(null);
    setDetailsError(err);
    if (!err) toast.success("Contact details saved");
  }

  const set = (k: keyof typeof details) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDetails((d) => ({ ...d, [k]: e.target.value }));

  return (
    <>
      <section aria-labelledby="profile-h" className={card}>
        <h2 id="profile-h" className="text-[14px] font-semibold text-[#0B1533]">Profile</h2>
        <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-start">
          <div className="flex flex-col items-center gap-2">
            {avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- public Storage URL, same as the sidebar avatar
              <img src={avatarUrl} alt="Your photo" className="size-20 rounded-full object-cover" />
            ) : (
              <span aria-hidden className="flex size-20 items-center justify-center rounded-full bg-[#EDF0F7] text-[20px] font-semibold text-[#5F6A88]">{initials(name)}</span>
            )}
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" id="avatar-file" onChange={(e) => void uploadPhoto(e.target.files?.[0])} />
            <div className="flex gap-1.5">
              <button type="button" className={`${btn.ghost} ${btn.sm}`} onClick={() => fileRef.current?.click()} disabled={busy === "photo"}>
                {busy === "photo" ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <Camera size={12} aria-hidden />}
                {avatarUrl ? "Change" : "Upload"}
              </button>
              {avatarUrl && (
                <button type="button" className={`${btn.danger} ${btn.sm}`} onClick={() => void removePhoto()} disabled={busy === "photo"} aria-label="Remove photo">
                  <Trash2 size={12} aria-hidden />
                </button>
              )}
            </div>
            <p className="text-[11px] text-[#5F6A88]">PNG, JPG or WebP, up to 2 MB</p>
            {photoError && <p role="alert" className="max-w-48 text-center text-[11px] text-[#C0392B]">{photoError}</p>}
          </div>

          <form className="flex min-w-0 flex-1 flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void saveName(); }}>
            <div>
              <label htmlFor="full-name" className={labelClass}>Display name</label>
              <input id="full-name" className={fieldClass} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-invalid={!!nameError} aria-describedby={nameError ? "full-name-err" : undefined} />
              {nameError && <p id="full-name-err" role="alert" className="mt-1 text-[11px] text-[#C0392B]">{nameError}</p>}
            </div>
            <div>
              <span className={labelClass}>Login email</span>
              <p className="text-[13px] text-[#3A4565]">{email}</p>
              <p className="mt-0.5 text-[11px] text-[#5F6A88]">Ask an HR admin to change your login email.</p>
            </div>
            <div>
              <button type="submit" className={btn.blue} disabled={busy === "name" || name.trim() === initialName.trim()}>
                {busy === "name" && <Loader2 size={12} className="animate-spin" aria-hidden />} Save name
              </button>
            </div>
          </form>
        </div>
      </section>

      <section aria-labelledby="details-h" className={card}>
        <h2 id="details-h" className="text-[14px] font-semibold text-[#0B1533]">Contact details</h2>
        <p className="mt-1 flex items-center gap-1.5 text-[12px] text-[#5F6A88]">
          <Lock size={12} aria-hidden /> Only you and HR admins can see these. All fields are optional.
        </p>
        {!detailsAvailable ? (
          <p role="alert" className="mt-4 rounded-lg border border-[#FFE3A3] bg-[#FFF3D6] px-4 py-3 text-[13px] text-[#8A5A00]">Contact details aren&rsquo;t set up yet (migration 241 is not applied).</p>
        ) : (
          <form className="mt-4 grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void saveDetails(); }}>
            <div>
              <label htmlFor="mobile" className={labelClass}>Mobile phone</label>
              <input id="mobile" type="tel" inputMode="tel" autoComplete="tel" className={fieldClass} placeholder="+63 917 123 4567" value={details.mobilePhone} onChange={set("mobilePhone")} maxLength={20} />
            </div>
            <div>
              <label htmlFor="contact-email" className={labelClass}>Contact email</label>
              <input id="contact-email" type="email" autoComplete="email" className={fieldClass} placeholder="name@example.com" value={details.secondaryEmail} onChange={set("secondaryEmail")} maxLength={254} />
            </div>
            <div>
              <label htmlFor="birthdate" className={labelClass}>Birthdate</label>
              <input id="birthdate" type="date" autoComplete="bday" className={fieldClass} value={details.birthdate} onChange={set("birthdate")} min="1900-01-01" />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="address" className={labelClass}>Address</label>
              <textarea id="address" autoComplete="street-address" rows={3} className={fieldClass} value={details.address} onChange={set("address")} maxLength={500} />
            </div>
            {detailsError && <p role="alert" className="text-[12px] text-[#C0392B] sm:col-span-2">{detailsError}</p>}
            <div className="sm:col-span-2">
              <button type="submit" className={btn.blue} disabled={busy === "details"}>
                {busy === "details" && <Loader2 size={12} className="animate-spin" aria-hidden />} Save contact details
              </button>
            </div>
          </form>
        )}
      </section>
    </>
  );
}
