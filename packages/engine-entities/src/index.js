// Phase 1 entities: species data, rhythm tables, herd composition.
// Build for Hell Creek first, extract on second game (spec §1.4).
// Behavior claims are research-based where evidence exists and labelled
// inference where it does not — see hell-creek/RESEARCH.md.
export const BEHAVIORS = ["idle","graze","forage","drink","move-to","rest","flee","threaten","display","hunt","follow-group","bathe","soar","roost"];
export function rhythmFor(species, phase) {
  return (species.rhythm || []).find(r => r.phase === phase) || { behavior: "idle" };
}

export const SPECIES = {
  triceratops: {
    id: "triceratops",
    name: "Triceratops",
    latin: "Triceratops horridus",
    diet: "Low browser: beak crops tough stems, dental batteries shear fibrous plants (palms, cycads, ferns, angiosperm shrubs) at 0.5–1.5 m.",
    temperament: "Calm megaherbivore; adults mostly found alone, young may have grouped — a small family group is our labelled inference, not a proven permanent herd.",
    defense: "Horns/frill primarily display, species recognition and rival contests (healed horn lesions); secondarily defense — head lowered, horns forward.",
    // Daily rhythm (inference from megaherbivore analogues; no direct
    // fossil evidence for time-of-day behavior).
    rhythm: [
      { phase: "dawn",      behavior: "graze", place: "graze" },
      { phase: "morning",   behavior: "graze", place: "graze" },
      { phase: "noon",      behavior: "drink", place: "drink" },
      { phase: "afternoon", behavior: "graze", place: "nest" },
      { phase: "dusk",      behavior: "move-to", place: "rest" },
      { phase: "night",     behavior: "rest",  place: "rest" },
    ],
    // Age classes from the skull growth series: babies stub horns/small
    // frill, juveniles brow horns curve backward, adults forward.
    ages: {
      adult:    { scale: 1.0,  lengthM: 8.5, horn: "forward", radius: 2.6, speed: 1.35 },
      juvenile: { scale: 0.55, lengthM: 4.6, horn: "backward", radius: 1.6, speed: 1.5 },
      baby:     { scale: 0.28, lengthM: 2.3, horn: "stub", radius: 0.9, speed: 1.7 },
    },
    herd: ["adult","adult","adult","adult","juvenile","juvenile","baby","baby","baby"],
  },
};
