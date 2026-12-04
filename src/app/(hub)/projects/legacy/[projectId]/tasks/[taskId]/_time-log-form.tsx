"use client";

import { useState } from "react";
import { Info, Loader2 } from "lucide-react";
import type { Json } from "@/types/database";
import { DurationInput } from "@/components/time-input/native-time-input";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { formatHoursAsHHMM, parseHHMMToHours } from "@/lib/timer/format";

// Shared inline add/edit form for the Time Logs tab (task 214; task 215 replaces the single
// decimal-hours input with Date + Start Time + End Time — hours is always computed server-side
// from the period, never trusted from the client). One component for both flows, switched by
// whether `initial` is passed, mirroring `_comment-editor.tsx`'s reuse pattern. Editing a
// timer-sourced entry's period only corrects `start_time`/`end_time`/`hours`/`date_logged` — its
// `timeline` event history is left untouched server-side (task 215 decision).
//
// Task 237 — takes `apiBasePath` (e.g. `/api/v2/tasks/{id}/time-logs`) instead of a raw
// `taskId`, so Issue Detail's Time Logs tab can import this component directly and point it at
// its own `/api/v2/tickets/{id}/time-logs` route, mirroring how `TaskAttachmentViewerModal`
// takes a caller-supplied `fetchUrl` instead of assuming a task-specific URL shape.
//
// Task 523 — Start & End vs Duration toggle (mirrors the Add Time Log modal on /dashboard/timelogs,
// tasks 292/294): Duration mode sends `duration_hours` and the row is stored with null start/end;
// an entry with no recorded period reopens in Duration mode.
const inputClass =
  "w-full px-2.5 py-1.5 rounded-[10px] border text-[12px] outline-none transition-colors border-[#E2E7F2] bg-[#F4F6FB] text-[#3A4565] focus:border-[#007BFF] focus:bg-white focus:ring-[3px] focus:ring-[#007BFF]/[0.14]";

export type TimeLogEntry = {
  id: string;
  date_logged: string;
  hours: number;
  note: string | null;
  source: "timer" | "manual";
  start_time: string | null;
  end_time: string | null;
  timeline: Json | null;
  created_at: string;
  display_name: string;
  can_edit: boolean;
};

// <input type="time"> wants local "HH:MM" (24h) — null/legacy entries with no recorded period
// come back blank, forcing the user to explicitly pick both times rather than guess-filling one.
function toTimeInputValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}`;
}

function combineDateTime(date: string, time: string): string {
  return new Date(`${date}T${time}:00`).toISOString();
}

type TimeMode = "period" | "duration";

function initialTimeMode(initial: TimeLogEntry | undefined): TimeMode {
  return initial && !initial.start_time && !initial.end_time ? "duration" : "period";
}

export function TimeLogForm({
  apiBasePath,
  initial,
  onSaved,
  onCancel,
}: {
  apiBasePath: string;
  initial?: TimeLogEntry;
  onSaved: (entry: TimeLogEntry) => void;
  onCancel: () => void;
}) {
  const [date, setDate] = useState(initial?.date_logged ?? new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState(toTimeInputValue(initial?.start_time ?? null));
  const [endTime, setEndTime] = useState(toTimeInputValue(initial?.end_time ?? null));
  const [timeMode, setTimeMode] = useState<TimeMode>(() => initialTimeMode(initial));
  const [duration, setDuration] = useState(() =>
    initial && initialTimeMode(initial) === "duration" ? formatHoursAsHHMM(initial.hours) : ""
  );
  const [note, setNote] = useState(initial?.note ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    let startIso: string | null = null;
    let endIso: string | null = null;
    let durationHours: number | null = null;
    if (timeMode === "period") {
      if (!date || !startTime || !endTime) {
        setError("Date, start time, and end time are required.");
        return;
      }
      startIso = combineDateTime(date, startTime);
      endIso = combineDateTime(date, endTime);
      if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
        setError("End time must be after start time.");
        return;
      }
    } else {
      // Same messages as the Add Time Log modal (/dashboard/timelogs).
      durationHours = parseHHMMToHours(duration);
      if (!date) {
        setError("Date is required.");
        return;
      }
      if (!duration) {
        setError("Duration is required.");
        return;
      }
      if (durationHours === null || durationHours <= 0) {
        setError("Enter a valid duration greater than 00:00.");
        return;
      }
      if (durationHours > 24) {
        setError("Duration cannot exceed 24 hours.");
        return;
      }
    }
    setSaving(true);
    setError(null);

    const url = initial ? `${apiBasePath}/${initial.id}` : apiBasePath;
    const res = await fetch(url, {
      method: initial ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date_logged: date,
        ...(timeMode === "period" ? { start_time: startIso, end_time: endIso } : { duration_hours: durationHours }),
        note: note.trim() || null,
      }),
    });

    if (res.ok) {
      const saved = await res.json();
      onSaved({
        id: initial?.id ?? saved.id,
        date_logged: saved.date_logged,
        hours: saved.hours,
        note: saved.note,
        source: saved.source ?? initial?.source ?? "manual",
        start_time: timeMode === "duration" ? null : saved.start_time ?? startIso,
        end_time: timeMode === "duration" ? null : saved.end_time ?? endIso,
        timeline: saved.timeline ?? initial?.timeline ?? null,
        created_at: saved.created_at ?? initial?.created_at ?? new Date().toISOString(),
        display_name: saved.display_name ?? initial?.display_name ?? "You",
        can_edit: true,
      });
    } else {
      const body = await res.json().catch(() => ({}));
      setError(body.error || "Failed to save time log.");
    }
    setSaving(false);
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-[10px] border border-[#E2E7F2] bg-[#F9FAFD] p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-wide text-[#5F6A88]">
          {timeMode === "period" ? "Start & End Time" : "Duration"}
        </span>
        <button
          type="button"
          onClick={() => {
            setTimeMode((m) => (m === "period" ? "duration" : "period"));
            // Switching modes swaps which time field(s) are on screen — drop any error left over
            // from the mode the user just left (same as the modal, task 294).
            setError(null);
          }}
          className="text-[11px] font-semibold text-[#0063D6] hover:underline cursor-pointer"
        >
          {timeMode === "period" ? "Enter duration manually" : "Set start and end time"}
        </button>
      </div>
      <div className="flex flex-wrap gap-2.5 sm:flex-nowrap">
        <div className={timeMode === "period" ? "flex-1 min-w-0 max-sm:basis-full" : "flex-1 min-w-0"}>
          <label className="text-[11px] font-semibold text-[#0B1533] mb-1 block">Date</label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${inputClass} bg-white`} />
        </div>
        {timeMode === "period" ? (
          <>
            <div className="flex-1 min-w-0">
              <label className="text-[11px] font-semibold text-[#0B1533] mb-1 block">Start Time</label>
              <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className={`${inputClass} bg-white`} />
            </div>
            <div className="flex-1 min-w-0">
              <label className="text-[11px] font-semibold text-[#0B1533] mb-1 block">End Time</label>
              <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className={`${inputClass} bg-white`} />
            </div>
          </>
        ) : (
          <div className="flex-1 min-w-0">
            <span className="mb-1 flex items-center gap-1">
              <label className="text-[11px] font-semibold text-[#0B1533]">Duration</label>
              <Tooltip>
                <TooltipTrigger render={
                  <button type="button" aria-label="About Duration" className="flex items-center justify-center text-[#5F6A88] hover:text-[#007BFF] cursor-pointer transition-colors">
                    <Info size={11} />
                  </button>
                } />
                <TooltipContent side="top">Enter the total time worked, e.g. 01:30 for 1 hour 30 minutes</TooltipContent>
              </Tooltip>
            </span>
            <DurationInput value={duration} onChange={(v) => { setDuration(v); if (error) setError(null); }} placeholder="00:00" />
          </div>
        )}
      </div>
      <div>
        <label className="text-[11px] font-semibold text-[#0B1533] mb-1 block">Notes (optional)</label>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          placeholder="What did you work on?"
          className={`${inputClass} bg-white resize-none`}
        />
      </div>
      {error && <p className="text-[11px] text-[#C0392B]">{error}</p>}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1.5 rounded-full text-[12px] font-medium text-[#5F6A88] hover:text-[#0B1533] cursor-pointer transition-colors"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#007BFF] text-white text-[12px] font-semibold hover:bg-[#0063D6] disabled:opacity-45 cursor-pointer transition-colors"
        >
          {saving ? <Loader2 size={13} className="animate-spin" /> : null}
          {initial ? "Save changes" : "Add Time Log"}
        </button>
      </div>
    </div>
  );
}
