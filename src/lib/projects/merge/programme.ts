// Task 570 — programme rows (project_phases / project_deliverables with source='programme') are never merged, moved or folded.
// They stay on the archived source. Only the tasks that sit under them are carried over, re-pointed at the target's programme row
// with the same identity — phase_number, or (phase_number, deliverable_key) — or unlinked (null) when the target has none.
// Pure: no I/O.

export type ProgrammePhase = { id: string; phase_number: number | null };
export type ProgrammeDeliverable = { id: string; phase_id: string | null; deliverable_key: string | null; name: string };
export type ProgrammeIndex = { phases: ProgrammePhase[]; deliverables: ProgrammeDeliverable[] };

export const NO_PROGRAMME: ProgrammeIndex = { phases: [], deliverables: [] };

/** source programme row id → target programme row id, or null when the target has no row with that identity. */
export type ProgrammeMaps = { phase: Map<string, string | null>; deliverable: Map<string, string | null> };

const dKey = (phaseNumber: number | null | undefined, key: string | null) => (phaseNumber == null || !key ? null : `${phaseNumber}|${key}`);

export function buildProgrammeMaps(src: ProgrammeIndex = NO_PROGRAMME, tgt: ProgrammeIndex = NO_PROGRAMME): ProgrammeMaps {
  const tgtPhase = new Map<number, string>();
  for (const p of tgt.phases) if (p.phase_number != null) tgtPhase.set(p.phase_number, p.id);
  const numberOf = (idx: ProgrammeIndex) => new Map(idx.phases.map((p) => [p.id, p.phase_number]));
  const srcNumber = numberOf(src), tgtNumber = numberOf(tgt);
  const tgtDeliverable = new Map<string, string>();
  for (const d of tgt.deliverables) {
    const k = dKey(d.phase_id ? tgtNumber.get(d.phase_id) : null, d.deliverable_key);
    if (k) tgtDeliverable.set(k, d.id);
  }
  const phase = new Map<string, string | null>();
  for (const p of src.phases) phase.set(p.id, p.phase_number != null ? tgtPhase.get(p.phase_number) ?? null : null);
  const deliverable = new Map<string, string | null>();
  for (const d of src.deliverables) {
    const k = dKey(d.phase_id ? srcNumber.get(d.phase_id) : null, d.deliverable_key);
    deliverable.set(d.id, k ? tgtDeliverable.get(k) ?? null : null);
  }
  return { phase, deliverable };
}

export const hasProgrammeRows = (idx: ProgrammeIndex | undefined) => !!idx && idx.phases.length > 0;
