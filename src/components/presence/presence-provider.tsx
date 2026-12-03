"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  resetPresence,
  setPresenceConnection,
  setPresenceOnline,
  setPresenceSelf,
} from "./presence-store";

// Task 508 — real-time online/offline status for staff. ONE Supabase Realtime Presence channel for
// the whole hub session, mounted once in V2HubShell (not per component). No table, no migration.
//
// PRIVACY NOTE: this is a PUBLIC channel (same as `wiki-presence`, task 402) and the payload is only
// `{ userId }`. Anyone holding the publishable key could join and read the user IDs of online staff,
// and could also track a fake ID. Private-channel authorization (`realtime.messages` RLS) is the
// documented follow-up. Test Users (task 476) use a separate channel so real users never see them
// and they never see real users.
const CHANNEL = "hub-presence";
const TEST_CHANNEL = "hub-presence-test";

type PresencePayload = { userId: string };

export function PresenceProvider({
  userId,
  isTestUser,
  children,
}: {
  userId: string | null;
  isTestUser: boolean;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!userId) return;
    let supabase: ReturnType<typeof createClient>;
    let channel: ReturnType<ReturnType<typeof createClient>["channel"]>;
    try {
      supabase = createClient();
      // Per-tab key, so one user's two tabs don't overwrite each other; online while any tab tracks.
      const key = `${userId}:${Math.random().toString(36).slice(2, 10)}`;
      channel = supabase.channel(isTestUser ? TEST_CHANNEL : CHANNEL, { config: { presence: { key } } });
    } catch {
      // Realtime unavailable: leave the store at "connecting" -> dots stay hidden ("unknown").
      setPresenceConnection("unavailable");
      return;
    }

    setPresenceSelf(userId);
    let subscribed = false;
    const track = () => {
      if (subscribed) void channel.track({ userId } satisfies PresencePayload).catch(() => {});
    };

    channel
      .on("presence", { event: "sync" }, () => {
        const flat = Object.values(channel.presenceState<PresencePayload>()).flat();
        setPresenceOnline(new Set(flat.map((entry) => entry.userId)));
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          subscribed = true;
          setPresenceConnection("live");
          track();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          // Never report "offline" for someone we merely can't see; supabase-js retries on its own
          // and a later SUBSCRIBED flips this back to live and re-tracks.
          subscribed = false;
          setPresenceConnection("unavailable");
        }
      });

    // Leave promptly when the tab is closed or hidden by the bfcache, and come back when restored.
    const onPageHide = () => {
      void channel.untrack().catch(() => {});
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) track();
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);

    // Sign-out from another tab, or an expired session, doesn't unmount the shell: drop out explicitly.
    const { data: authSub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        subscribed = false;
        void supabase.removeChannel(channel);
        resetPresence();
      }
    });

    return () => {
      subscribed = false;
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      authSub.subscription.unsubscribe();
      void supabase.removeChannel(channel);
      resetPresence();
    };
  }, [userId, isTestUser]);

  return <>{children}</>;
}
