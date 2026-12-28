// Later, optional: health, hunger, thirst, temperature, crafting. Not in Hell Creek v1.
export function survival(options = {}) {
  return { name: "survival", register(engine) { engine.plugins.survival = { options }; } };
}
