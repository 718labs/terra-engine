// Phase 2: observe/sketch/track/listen verbs, journal UI, discoveries.
export function naturalist(options = {}) {
  return { name: "naturalist", register(engine) { engine.plugins.naturalist = { options }; } };
}
