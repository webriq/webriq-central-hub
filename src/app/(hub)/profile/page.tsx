import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { V2_ROUTES } from "@/config/constants";
import { createClient } from "@/lib/supabase/server";
import { ProfileForm } from "./_profile-form";
import { PushDevice } from "./_push-device";
import { NotificationMutes } from "./_notification-mutes";
import { isMissingTable } from "@/app/api/me/_auth";

export const metadata: Metadata = { title: "My profile" };
export const dynamic = "force-dynamic";

// Task 662 — the signed-in user's own profile: name + photo, private contact details, push on this
// device, per-type push mutes. Everything is read with the session client (own-row RLS).
export default async function ProfilePage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(V2_ROUTES.DASHBOARD);
  const { data: profile } = await supabase.from("profiles").select("full_name, avatar_url, role").eq("id", user.id).maybeSingle();
  if (!profile || profile.role === "client") redirect(V2_ROUTES.DASHBOARD); // A-5

  const [details, prefs] = await Promise.all([
    supabase.from("profile_private_details").select("mobile_phone, secondary_email, birthdate, address").eq("profile_id", user.id).maybeSingle(),
    supabase.from("notification_preferences").select("event_type, push").eq("profile_id", user.id),
  ]);

  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl space-y-5 px-4 py-6.5 sm:px-8">
      <header>
        <h1 className="text-xl font-bold text-[#0B1533]">My profile</h1>
        <p className="mt-1 text-[13px] text-[#5F6A88]">Your name and photo are shown across the Hub. Contact details are private.</p>
      </header>
      <ProfileForm
        email={user.email ?? ""}
        initialName={profile.full_name ?? ""}
        initialAvatarUrl={profile.avatar_url}
        initialDetails={details.data ?? null}
        detailsAvailable={!isMissingTable(details.error?.code)}
      />
      <PushDevice />
      <NotificationMutes initialMuted={(prefs.data ?? []).filter((p) => p.push === false).map((p) => p.event_type)} />
    </div>
  );
}
