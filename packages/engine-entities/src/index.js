// Phase 1: species data, rhythm tables, state machines, herding/flocking,
// alarm propagation, predator patrols, simulation radius. Stub in Phase 0 —
// build for Hell Creek first, extract on second game (spec §1.4).
export const BEHAVIORS = ["idle","graze","forage","drink","move-to","rest","flee","threaten","display","hunt","follow-group","bathe","soar","roost"];
export function rhythmFor(species, phase) {
  return (species.rhythm || []).find(r => r.phase === phase) || { behavior: "idle" };
}
