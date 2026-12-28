// Later: encounters, party, turn-based combat, catching, XP/evolution. Deliberately last.
export function battle(options = {}) {
  return { name: "battle", register(engine) { engine.plugins.battle = { options }; } };
}
