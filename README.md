# Terra Engine

Reusable WebGL world engine for explorable 3D browser worlds — renderer,
chunked terrain, living day/night clock, entities, plugins, and crash-proof
state. Games are separate, mostly-data repos that pin an engine version.
First game: **Hell Creek** (Late Cretaceous naturalist exploration).

Approved design: `SPEC.md` (Dec 28, 2026). Phase 0 = engine skeleton:
terrain, sky, day cycle, walk around.

## Layout (pnpm workspace monorepo)

- `packages/engine-core` — Three.js renderer, terrain, sky/clock, player, input
- `packages/engine-state` — dual-slot autosave with checksum, migration, export/import
- `packages/engine-entities` — species/rhythm/behavior system (Phase 1)
- `packages/engine-ui` — HUD shell, panels, PWA shell pieces
- `plugins/` — naturalist (Phase 2), battle, puzzle, survival (later)
- `examples/sandbox-world` — tiny test world
- `tests/` — headless logic tests (`node --test tests/*.test.mjs`)

## Develop

```sh
corepack enable && pnpm install   # workspace linking for local dev
node --test tests/*.test.mjs      # headless tests, no install needed
```

Games consume the engine via `workspace:*` / `file:` during co-development and
pin exact semver versions for release. Hell Creek vendors the engine packages
into its own `vendor/terra/` (via its `scripts-build.mjs`) so the staging
site runs standalone on GitHub Pages with no build step.

Reusability rule: build for Hell Creek first; extract only what the second
game also needs.
