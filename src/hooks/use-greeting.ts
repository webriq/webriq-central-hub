"use client";

import { useEffect, useState } from "react";
import { GREETING_FADE_MS, readGreetingUntil, setGreetingUntilCookie } from "@/lib/dashboard/layout-hints";

const TIME_GREETINGS: Record<string, string[]> = {
  morning:   ["Good morning", "Morning!", "Rise and shine", "Hey, good morning"],
  noon:      ["Good noon", "Hey there", "Happy lunch hour"],
  afternoon: ["Good afternoon", "Afternoon!", "Hey, good afternoon"],
  evening:   ["Good evening", "Evening!", "Hey, good evening"],
  night:     ["Still at it?", "Burning the midnight oil", "Working late"],
};

function getTimeBucket(): string {
  const h = new Date().getHours();
  if (h < 12) return "morning";
  if (h < 13) return "noon";
  if (h < 17) return "afternoon";
  if (h < 21) return "evening";
  return "night";
}

function pickGreeting(bucket: string): string {
  const pool = TIME_GREETINGS[bucket] ?? TIME_GREETINGS.morning;
  return pool[Math.floor(Math.random() * pool.length)];
}

function formatCurrentDate(): string {
  const d = new Date();
  const day = d.toLocaleDateString("en-US", { weekday: "long" });
  const month = d.toLocaleDateString("en-US", { month: "long" });
  return `${day}, ${month} ${d.getDate()} · ${d.getFullYear()}`;
}

const FADE_DELAY_MS = GREETING_FADE_MS;
const SESSION_KEY = "hub_greeting_ts";

export function useGreeting(displayName: string | null) {
  const firstName = displayName?.split(" ")[0] ?? "there";
  // "show": greeting shown. "faded": the 3-minute fade ran, opacity only so the layout keeps its
  // space (task 554). "gone": removed from the layout (expired before mount, or the user clicked it).
  const [mode, setMode] = useState<"show" | "faded" | "gone">("show");
  // null on both server + initial client render — prevents SSR hydration mismatch
  const [phrase, setPhrase] = useState<string | null>(null);
  const [dateLabel, setDateLabel] = useState<string | null>(null);

  useEffect(() => {
    // Deferred via setTimeout to avoid direct-setState-in-effect lint rule
    const phraseTimer = setTimeout(() => {
      setPhrase(pickGreeting(getTimeBucket()));
      setDateLabel(formatCurrentDate());
    }, 0);

    const now = Date.now();
    const stored = sessionStorage.getItem(SESSION_KEY);
    let shownAt = stored ? parseInt(stored, 10) : now;
    if (!stored) {
      // Task 555: a new tab has no sessionStorage, but the cookie is browser-wide. Take the fade-at
      // time another tab of this session stored, so every tab agrees with what the server decided.
      const until = readGreetingUntil(now);
      if (until !== null) shownAt = until - FADE_DELAY_MS;
      sessionStorage.setItem(SESSION_KEY, String(shownAt));
    }
    const remaining = FADE_DELAY_MS - (now - shownAt);
    // Task 554: mirror the fade-at time into a cookie so the server page can skip reserving the
    // greeting's height when a load happens after the fade (it would collapse right after mount).
    setGreetingUntilCookie(shownAt + FADE_DELAY_MS);
    const fadeTimer = setTimeout(() => setMode(remaining <= 0 ? "gone" : "faded"), remaining <= 0 ? 0 : remaining);

    return () => {
      clearTimeout(phraseTimer);
      clearTimeout(fadeTimer);
    };
  }, []);

  return {
    visible: mode !== "gone",
    faded: mode === "faded",
    text: phrase ? `${phrase}, ${firstName} ✦` : null,
    dateLabel,
    dismiss: () => setMode("gone"),
  };
}
