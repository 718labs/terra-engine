// Later (Myst-like): hotspots, inventory, JSON puzzle state machines, node navigation.
export function puzzle(options = {}) {
  return { name: "puzzle", register(engine) { engine.plugins.puzzle = { options }; } };
}
