# Terra Engine + Hell Creek — Design Specification

**Date:** December 28, 2026
**Status:** Approved by Akito Dec 28, 2026 (all recommendations accepted; engine named Terra Engine). No code built yet.
**Scope:** A reusable WebGL world engine (separate repo, pnpm monorepo) plus its first game: a Late Cretaceous Hell Creek dinosaur naturalist exploration game. Client-only, mobile-first, installable PWA.

---

## 1. Vision and design pillars

### 1.1 The idea in one paragraph

Build one engine that renders and simulates explorable 3D worlds in the browser, then ship many games on it as mostly-data content packs: a dinosaur naturalist world first, then a Myst-like puzzle island, a creature-collecting game, a nature explorer. The engine owns rendering, terrain, entities, time, interaction, and crash-proof state. Each game owns its world data, species, writing, and one or two gameplay plugins. A new game should be 90% content authoring and 10% code.

### 1.2 Design pillars

1. **Discovery is progression.** Knowledge gates progress, not levels or stats. Learning when the T. rex patrols, where the herd waters at noon, and which calls mean danger is the game. This holds across every planned world: the Myst-like teaches rules, the creature game teaches habitats, Hell Creek teaches rhythms.
2. **Time is a system, not a backdrop.** A living day/night cycle drives light, fog, sound, and creature behavior. The same riverbank is four different places across a day. A frozen time of day is explicitly rejected.
3. **Data over code.** Worlds, species, rhythms, journal entries, and puzzles are JSON. If a designer (Akito) can express it in a table, it should not require engine code.
4. **Respect the player's hours.** Dual-slot crash-proof autosave with checksum, silent saves, resume exactly where you left off. Proven in The Ninth Bell; non-negotiable here.
5. **Phones first.** Mobile-first responsive, touch and mouse/keyboard both first-class, installable PWA, offline play, minimal HUD. Mobile screen real estate is precious: display only what is necessary.
6. **Ship lean.** Akito is on the free Muse allowance. Design first, placeholder art, batch asset generation, no rebuilding. Every phase below has exit criteria so work stops when it is done, not when it is perfect.

### 1.3 What the engine is / is not

**Is:** a Three.js-based renderer and simulation shell for small, dense, explorable worlds (roughly 1–4 km² playable), with entity behaviors, a clock, weather hooks, interaction verbs, plugins, and a save system.

**Is not:** a general-purpose game engine competing with Unity/Godot; a physics engine (simple collision only); a multiplayer framework (pass-and-play and solo first, per Akito's games standard); a realistic-graphics renderer (stylized low-poly is the art direction, §9). Combat is not in the engine core — it arrives later as a plugin if a game needs it.

### 1.4 Reusability rule

Build for Hell Creek first. Extract to the engine only what the second game also needs. The renderer, terrain, clock, entities, interaction, and save system are obviously shared and are engine from day one. The journal starts life inside the naturalist plugin; if the Myst-like wants one, it gets promoted then. Over-abstracting for hypothetical games is how engines die unfinished.

---

## 2. Repository structure

### 2.1 Layout

**Engine repo** (working name: `world-engine`, see §13) — pnpm workspace monorepo:

```
world-engine/
  package.json            # pnpm workspace root
  pnpm-workspace.yaml
  packages/
    engine-core/          # renderer, terrain, sky/clock, player, input, audio
    engine-state/         # save system, flags, migration, export/import
    engine-entities/      # creature/NPC behavior, spawning, flocking
    engine-ui/            # HUD shell, menus, map, journal frame, PWA shell
  plugins/
    plugin-naturalist/    # observe/photograph/track/listen, journal, discovery
    plugin-battle/        # (later) encounters, party, turn-based combat
    plugin-puzzle/        # (later) hotspots, inventory, puzzle state machines
    plugin-survival/      # (later) health, hunger, crafting
  examples/
    sandbox-world/        # tiny test world that exercises every engine system
  SPEC.md
  README.md
```

**Game repos** — one per game, e.g. `hell-creek/`:

```
hell-creek/
  package.json            # depends on engine packages, pinned versions
  src/main.js             # thin boot: load world data, register plugins, start
  world/
    world.json            # terrain, biomes, spawn tables, POIs (§4)
    species.json          # species definitions + rhythm tables
    journal.json          # discovery entries, writing
    dialogue.json         # (if the game has NPCs)
  assets/                 # models, textures, audio (atlased, §9)
  public/                 # manifest, icons (PNG/ICO/Apple-touch), sw.js
  SPEC.md
  README.md
```

### 2.2 Why this shape

- **Engine separate from games:** games ship on their own schedules; an engine update never silently breaks a shipped game because each game pins exact engine versions.
- **pnpm workspaces:** Akito is moving off npm's node_modules pile. pnpm's shared store plus workspace linking makes local engine development painless — edit engine, game sees it immediately via `workspace:*` during development, then pin a published version for release.
- **Plugins inside the engine repo** (not per-game): battle/puzzle/naturalist/survival are reusable gameplay modules. A game opts into the ones it needs. If a plugin turns out to be single-game, it can move into that game later; starting shared forces clean boundaries.

### 2.3 Versioning and consumption

- Engine packages use semver. Breaking API change = major bump. Games pin exact versions (`"@world/engine-core": "0.3.1"`), upgrade deliberately, re-test, ship.
- During active co-development, games link the local engine via pnpm workspace protocol or a `file:` path; releases pin registry/git versions.
- Each game repo carries its own `SPEC.md` (Akito's standing rule) and versioned CSS/JS assets (`?v=YYYYMMDD-<short-sha>`) tied to the service-worker cache, per the existing 718labs PWA standard.

### 2.4 What a game's boot code looks like

Deliberately boring — if boot code grows, the engine is missing a feature:

```js
import { createEngine } from '@world/engine-core';
import { naturalist } from '@world/plugin-naturalist';
import world from '../world/world.json';
import species from '../world/species.json';
import journal from '../world/journal.json';

const engine = createEngine({ canvas, world, species });
engine.use(naturalist({ journal }));
engine.start(); // loads save, resumes position/time/state
```

---

## 3. Engine core modules

### 3.1 Renderer (`engine-core/render`)

Three.js. No raw WebGL — Three.js is battle-tested, and writing a renderer from scratch would burn the token budget on solved problems.

- Scene graph, perspective camera (first/third person, §13), fog, tone mapping.
- Lighting: one directional sun (shadow-casting, tight shadow camera following the player), hemisphere ambient, moonlight at night. Shadows are the most expensive thing on phones; budget is one shadow map, 1024², updated only when the sun moves enough to notice.
- Instancing everywhere vegetation/props repeat: `InstancedMesh` for trees, ferns, rocks, grass tufts. Target under ~150 draw calls on a mid phone (§9).
- Texture atlases: one atlas per biome set, one for creatures. No per-object textures.
- Post-processing: none in v1. Color grading via tone mapping and fog color only. Bloom etc. can be a later opt-in if performance headroom exists.

### 3.2 Terrain and world streaming (`engine-core/world`)

- Heightmap-based terrain, authored as a grayscale image or generated from seeded noise + hand-placed features (river channel, bluffs). Hell Creek: ~2×2 km playable, gentle floodplain relief — no mountains needed, which keeps terrain cheap.
- Chunked into a grid (e.g. 8×8 chunks of 256 m). Chunks near the player render full detail; distant chunks render a low-poly skirt with biome-colored vertex colors so the horizon never shows holes. With a 2 km world and fog, full streaming may be unnecessary in v1 — but the chunk structure exists from day one so bigger worlds don't need a rewrite.
- LOD: vegetation instances fade/scale out beyond a radius; creature models have 2 LODs (full, silhouette) swapped by distance.
- Water: one animated shader plane for the river and ponds, fresnel + moving normal noise. No reflections in v1 (expensive); sky-color tint sells it.
- Collision: heightmap sampling for ground height (player and creatures stand on terrain), plus simple cylinder colliders for trees/rocks/structures. No physics engine.

### 3.3 Sky, clock, weather (`engine-core/clock`)

The clock is core, per Akito's decision.

- Configurable day length; Hell Creek default **20 real minutes per in-game day**. Time of day is part of save state.
- Phases: dawn, morning, noon, afternoon, dusk, night — defined by sun angle, not wall-clock, so worlds at different latitudes/seasons still work.
- Sun position drives: directional light angle/color/intensity, hemisphere colors, fog color/density, sky gradient (shader or large gradient dome), star visibility, moon.
- Events: `onPhaseChange(phase)`, `onDayChange(dayCount)`, plus a continuous `timeOfDay` value plugins and behaviors read.
- Weather (Phase 4 / later): rain, fog banks, overcast, heat shimmer — a state machine on the same subscription system, modifying light/fog/audio and creature behavior modifiers (herds bunch in rain, pterosaurs ground in storms). Interface defined now, implementation later.

### 3.4 Player controller and input (`engine-core/player`, `engine-core/input`)

- Walk / run / crouch-sneak / swim (surface). No jumping in v1 (Hell Creek doesn't need it; add when a game does).
- Camera: recommendation in §13 (third person with optional first-person observe mode).
- Input abstraction: actions (`move`, `look`, `interact`, `observe`, `journal`, `map`) mapped from keyboard/mouse, touch (virtual stick + drag-look + tap verbs), and gamepad later. Plugins register verbs; the input layer surfaces them contextually — no form-like UI, no pill confusion: when a verb is available, it appears as a full-sentence action ("Observe the Triceratops herd"), per the Ninth Bell lesson.
- Pointer lock on desktop for mouse-look; drag-look on touch.

### 3.5 Audio (`engine-core/audio`)

- WebAudio, all procedural or small loops: wind, river, insects, dawn chorus, night crickets, distant dinosaur calls. Audio is half the atmosphere and cheap in tokens compared to art.
- Soundscape crossfades by phase and biome. Creature calls are positional (panner nodes) — hearing a T. rex before seeing it is a designed moment.
- Mute toggle, respects device silent expectations, no audio before first user gesture (browser rule).

### 3.6 Interaction (`engine-core/interact`)

- Raycast/nearest-target detection: the engine knows what the player is looking at or near, and asks registered plugins which verbs apply.
- Verbs are full-sentence, contextual, and few. If nothing is in range, no buttons. HUD stays nearly empty (§9).

---

## 4. World data format

All content is JSON. Sketches below are illustrative, not final schema; the engine validates on load and fails loudly in development.

### 4.1 `world.json`

```jsonc
{
  "id": "hell-creek",
  "name": "Hell Creek, 68 Million Years Ago",
  "sizeMeters": [2048, 2048],
  "heightmap": "assets/heightmap.png",
  "dayLengthMinutes": 20,
  "startTime": 0.30,              // fraction of day: morning
  "spawn": { "x": 0, "z": 640, "heading": 180 },
  "biomes": [
    { "id": "floodplain", "groundAtlas": "floodplain", "vegetation": ["fern", "horsetail", "grass-tuft"],
      "density": 0.8, "ambientAudio": "meadow" },
    { "id": "river", "waterLevel": 12.5, "vegetation": ["reed", "willow-analog"], "ambientAudio": "river" },
    { "id": "forest", "vegetation": ["magnolia", "conifer", "palm-analog"], "density": 1.0, "ambientAudio": "forest" },
    { "id": "fern-prairie", "vegetation": ["fern", "cycad"], "density": 0.6 },
    { "id": "badlands", "vegetation": ["scrub"], "density": 0.15 }
  ],
  "biomeMap": "assets/biome-map.png",   // painted regions, sampled per chunk
  "pointsOfInterest": [
    { "id": "watering-hole", "name": "The Watering Hole", "x": 120, "z": -40, "radius": 60,
      "discovery": "poi-watering-hole" },
    { "id": "nesting-ground", "name": "Nesting Ground", "x": -420, "z": 300, "radius": 80,
      "discovery": "poi-nesting" }
  ],
  "spawnTables": [
    { "species": "triceratops", "group": [6, 12], "home": "watering-hole", "radius": 500 },
    { "species": "tyrannosaurus", "group": [1, 1], "home": "badlands-edge", "radius": 1200 }
  ]
}
```

### 4.2 `species.json` — definitions with rhythm tables

```jsonc
{
  "id": "triceratops",
  "name": "Triceratops horridus",
  "diet": "herbivore",
  "sizeClass": "large",
  "speed": { "walk": 1.2, "flee": 5.0 },
  "senses": { "sight": 60, "hearing": 40, "smell": 50 },
  "temperament": { "boldness": 0.6, "aggression": 0.3 },
  "social": { "type": "herd", "cohesion": 0.8 },
  "rhythm": [
    { "phase": "dawn",      "behavior": "graze",  "where": "floodplain" },
    { "phase": "morning",   "behavior": "graze",  "where": "floodplain" },
    { "phase": "noon",      "behavior": "drink",  "where": "river" },
    { "phase": "afternoon", "behavior": "graze",  "where": "fern-prairie" },
    { "phase": "dusk",      "behavior": "move",   "where": "forest-edge" },
    { "phase": "night",     "behavior": "rest",   "formation": "circle" }
  ],
  "calls": ["triceratops-grunt", "triceratops-bellow"],
  "journal": ["tri-first-sighting", "tri-herd-circle", "tri-frill-display"]
}
```

Rhythm tables are the heart of the design: behavior is data, authored per species, readable at a glance. A new species is a JSON entry plus a model.

### 4.3 `journal.json`

Discovery entries with trigger conditions evaluated by the naturalist plugin:

```jsonc
{
  "id": "tri-herd-circle",
  "species": "triceratops",
  "title": "The Night Circle",
  "trigger": { "verb": "observe", "behavior": "rest", "phase": "night", "minSeconds": 20 },
  "text": "Adults face outward, juveniles in the middle. Nothing hunts this herd at night without announcing itself first…",
  "fact": "Triceratops frills may have served display as much as defense; bone beds suggest herds died together in floods."
}
```

Writing is Akito's strength and the game's soul; entries pair an in-world observation with a real paleontology note, clearly separated.

---

## 5. Entity and behavior system (`engine-entities`)

### 5.1 Model

Each creature is an entity with: species reference, position/heading, current behavior state, group membership, and a small set of drives (hunger, thirst, fear, rest) that nudge behavior selection. No heavy AI: a finite state machine per entity, driven by its species rhythm table, modified by drives and immediate stimuli (player proximity, predator presence, weather).

Behavior states in v1: `idle`, `graze/forage`, `drink`, `move-to`, `rest/sleep`, `flee`, `threaten/display`, `hunt` (predators), `follow-group`, `drink`, `bathe` (river species), `soar/roost` (pterosaurs). States are engine-level; species pick from them in data.

### 5.2 Groups: herding and flocking

- Herds (Triceratops, Edmontosaurus): cohesion + separation + shared heading, leaderless. Group has a shared state (the rhythm behavior) and a shared alarm level; one animal fleeing raises the group's.
- Flocks (birds, Struthiomimus): boids-lite in 2D for ground flocks; pterosaurs circle thermal points at altitude.
- Solitary species (T. rex, Ankylosaurus) skip group logic entirely.

### 5.3 Predator/prey and danger

- Predators have hunt windows from their rhythm table (T. rex: dawn and dusk patrols). Outside them, they rest or move and ignore prey unless stumbled upon.
- Prey alarm propagates through the group; alarm calls are audio events the player can learn.
- The player is treated as a small, strange animal: most species ignore a still, distant player; approach too close and herbivores threaten then flee, predators investigate. There is no combat and no player health bar in v1 — danger is expressed as being charged, knocked down, screen shake, and waking at the last rest point with time advanced. Fear without a fail state (§8.6).

### 5.4 Performance discipline

- Full simulation only within a radius of the player (e.g. 300 m). Beyond it, groups move as single points on their rhythm schedule and materialize when approached. A 2 km world with ~150 creatures stays cheap.
- Behavior ticks staggered (each entity thinks a few times per second, not every frame).

---

## 6. Plugin system

### 6.1 Contract

A plugin is a package exporting `register(engine, options)`. On registration it may:

- **Subscribe to events:** `onPhaseChange`, `onDayChange`, `onEnterBiome`, `onDiscover`, `onInteract`, `onEntityStateChange`, `onWeatherChange`, `onSave`, `onLoad`.
- **Register verbs:** contextual actions with a label function and an availability predicate ("Observe the herd" when looking at creatures within range).
- **Add UI panels:** journal, party screen, inventory, puzzle close-up — rendered inside the engine-ui shell so every game looks consistent.
- **Own a state slice:** a namespaced object the save system serializes (§7). Plugins never write outside their slice.
- **Add entity components:** e.g. battle plugin adds HP/moves to entities; survival adds hunger.

Lifecycle: `register → init(world data) → start → (events) → serialize/deserialize on save/load`. Plugins declare engine-version compatibility in their package.json; the engine refuses mismatched majors with a clear error.

### 6.2 Planned plugins

**plugin-naturalist (v1, Hell Creek).** Verbs: observe (hold to study, fills a progress ring, unlocks journal entries), photograph/sketch (captures a framed view into the journal), track (follow footprint trails and dung/feeding sign to find species), listen (directional audio focus, identifies calls). Journal UI with species pages, discovery checklist per species, map pins for POIs. Progression = journal completion and field-guide ranks.

**plugin-battle (later, creature game).** Encounter triggers from tall grass / contact, turn-based battle scene (separate camera setup on the same renderer), party and storage, catching, XP/evolution. This is the largest plugin and deliberately last — it shares almost nothing with naturalist beyond entities and state.

**plugin-puzzle (later, Myst-like).** Hotspot close-ups, inventory, puzzle state machines defined in JSON (levers, codes, sequence locks), journal of found documents. Node-based navigation mode: the same engine with movement constrained to authored viewpoints, scenes rendered in 3D rather than pre-rendered images — solving the Myst art-consistency problem by rendering the island for real.

**plugin-survival (later, optional).** Health, hunger, thirst, temperature, crafting. Only if a game wants it; Hell Creek v1 explicitly does not.

### 6.3 Balance rule

If two plugins need the same thing, it moves into the engine. If one plugin needs it, it stays in the plugin. The event bus and verb registry are engine; everything gameplay-flavored starts in a plugin.

---

## 7. State management and save system (`engine-state`)

Direct descendant of The Ninth Bell's proven design:

- **Dual-slot autosave (A/B atomic swap):** every meaningful action and on page hide/unload, write to the inactive slot, read back, verify checksum, then flip the active pointer. A crash mid-write leaves the previous slot intact.
- **Checksum:** each slot carries a hash of its payload; a corrupt slot is quarantined and the other slot loads, with a quiet notice to the player.
- **Save contents:** engine core (player position/heading, time of day, day count, world flags, discovered POIs, entity group states at schedule level) plus one slice per registered plugin (journal progress, party, inventory, puzzle states).
- **Versioning and migration:** save format versioned; migrations are small pure functions chained v1→v2→v3, tested headlessly (§11). A shipped game must never eat a player's progress on update.
- **Export/import:** save as JSON file or copyable code with checksum — backup, device transfer, and support debugging. Same as Ninth Bell.
- **Silent saves:** no save-state UI during play. A tiny, fading "saved" dot at most. Manual slots live deep in the pause menu.
- **localStorage** in v1 (saves are small — flags and progress, not world geometry). IndexedDB only if a game outgrows it.

---

## 8. Hell Creek — the first game

### 8.1 Setting

Hell Creek Formation, Montana, ~68 million years ago, late Maastrichtian. A river floodplain: meandering river, oxbow ponds, magnolia and conifer forest, fern prairies, badlands bluffs at the edge. Flowering plants are new and spreading; the world looks lush but not modern — no grass lawns, no oaks, no songbirds as we know them. The player is a field naturalist with a journal, a sketch kit, and no weapons. How they got there is not explained; the journal's first page is blank.

### 8.2 Map and biomes

~2×2 km playable, bounded naturally by river bends, bluffs, and dense forest (no invisible walls where avoidable; soft turn-back messaging where not).

| Biome | Character | Key species | Best time |
|---|---|---|---|
| River & watering hole | Open banks, mud, reeds | Edmontosaurus, turtles, crocodylians, herds drinking | Noon |
| Floodplain meadow | Ferns, horsetails, flowering shrubs | Triceratops, Thescelosaurus | Morning |
| Forest | Magnolia/conifer canopy, shade, leaf litter | Pachycephalosaurus, small mammals, birds | Dawn, dusk |
| Fern prairie | Open sightlines, cycads | Struthiomimus, Ankylosaurus | Afternoon |
| Badlands edge | Dry gullies, scrub, bones | Dakotaraptor, T. rex patrol route | Dawn, dusk |
| Nesting ground (POI) | Mounds, eggshell, guarding adults | Edmontosaurus / Triceratops | All day, tense |

Points of interest: the watering hole, nesting ground, a fossil bonebed (ironically, bones of the same animals alive around you), a fallen giant conifer bridge over a gully, a hot spring, the bluff overlook (the one place to see the whole valley and plan).

### 8.3 Species roster (14)

Each species: model (low-poly, §9), rhythm table, calls, 3–5 journal discoveries, at least one time-locked behavior worth waiting for.

1. **Tyrannosaurus rex** — solitary apex. Crepuscular: patrols badlands edge and river crossings at dawn/dusk, rests in forest shade at midday, mostly heard at night. Journal: distant call, patrol route, resting, feeding on a carcass, the silence other animals make.
2. **Triceratops** — herd grazer (§4.2 rhythm). Night circle is the signature discovery.
3. **Edmontosaurus** — big hadrosaur herd, loud, nervous, crested calls at dawn; nesting ground guardians.
4. **Ankylosaurus** — solitary armored browser, unhurried, tail-club threat display if crowded. Nearly impossible to startle; a calm first close encounter.
5. **Pachycephalosaurus** — forest edge, head-butting displays between rivals at dawn.
6. **Thescelosaurus** — small, quick, everywhere; the tutorial animal — easy to observe, teaches the verb.
7. **Struthiomimus** — ostrich-mimic flock, fast, skittish; photographing one standing still is a small achievement.
8. **Dakotaraptor** — mid-size raptor, pairs, dusk hunter of small prey; the second danger after T. rex.
9. **Quetzalcoatlus** (or smaller pterosaur) — soars on midday thermals, roosts on bluffs at dusk, walks awkwardly on the ground at the river. Scale moment when its shadow crosses you.
10. **Borealosuchus** (crocodylian) — river ambush stillness; basking at noon, eyes-only at dusk.
11. **Basilemys** (turtle) — slow riverbank presence; children will love it.
12. **Alphadon / early mammal** — nocturnal, tiny, only findable at night in the forest with the listen verb. Rewards staying out after dark.
13. **Avisaurus / early bird** — dawn chorus in the canopy, flocks at dusk.
14. **Gar / fish school** (ambient) — river surface life, jumps at dusk; pure atmosphere, no journal pressure.

Stretch (post-v1): Torosaurus, Nanotyrannus (controversial — could be a journal note), champsosaur, ammonites in the river shallows as collectible fossils.

### 8.4 Player verbs (naturalist plugin)

- **Observe** — hold focus on a creature; progress ring; completing an observation under the right conditions (behavior, phase, distance) unlocks journal entries. Observing is the core loop.
- **Sketch** — frame a view, capture it into the journal as a "plate" (screenshot with a paper-toned filter). Collection without combat.
- **Track** — footprint trails, dung, feeding sign, and broken vegetation persist for a while and point toward species; following sign is how you find nocturnal/rare animals.
- **Listen** — hold to focus hearing: directional indicators for calls, identification once a species' call is journaled. Essential at night and in forest.

Movement verbs: walk, run (noisy — startles animals), crouch (quiet, slow), swim. Stealth is noise + line-of-sight + wind direction simplified to distance; no stealth meter UI — animal body language is the meter (heads up = noticed, alarm call = leave).

### 8.5 Progression

- Journal completion per species (sighting → behaviors → signature moment), POI discoveries, sketch plates.
- Field-guide ranks (Observer → Naturalist → Field Authority) unlocking: better sketch kit (zoom), call identification, map annotations, a rest camp with a fire (safe night observation point).
- No XP, no levels, no currency. The reward is access and understanding — and the writing.

### 8.6 Danger without combat

T. rex and Dakotaraptor can charge. Being caught = knockdown, fade, wake at camp or last rest point, time advanced a few hours, journal intact, nothing lost but time. Tension comes from sound, silence, and knowing the patrol schedule — and from choosing to observe a predator at dusk anyway because the journal entry is worth it. No death, no game over, consistent with Akito's no-death stance in The Ninth Bell.

### 8.7 Story undertone

Decision: **no asteroid, no cutscene, no explicit doom in v1.** The undertone is present only in the journal's framing — entries occasionally note how complete and balanced this world is — and in one optional discovery: a bright new star that wasn't there on day one, visible at night, journaled without comment if the player notices it. Players who know, know. It costs almost nothing, respects the tone, and leaves a door open for a later chapter. Justification: Hell Creek's power is that it is a living world, not a countdown; making the ending explicit would shrink every quiet moment into foreshadowing.

### 8.8 Session shape, first-timer clarity, replay

- **Session:** 10–30 minutes fits one in-game day (20 min) or a dawn-to-noon outing. Autosave makes stopping anywhere safe. Commute-friendly, per Akito's games standard.
- **First five minutes:** spawn at morning on the floodplain, Thescelosaurus nearby, one contextual verb ("Observe the Thescelosaurus"), journal opens with first entry, distant Edmontosaurus call, watering hole visible. No tutorial screens; the world teaches.
- **Replay:** journal completion across times of day, sketch collection, rank unlocks, weather (later), and simply returning — the valley at dawn in fog is its own reason. Daily-seed variation later: a "field assignment" of the day (observe X doing Y) for return visits.

---

## 9. Art direction and performance

- **Style:** low-poly stylized, flat-shaded, strong silhouettes, painterly color palette per phase of day. Dinosaurs read by shape and motion, not texture detail. This is achievable with generated/primitive-based models, consistent across species, and kind to phone GPUs. No photographic assets (copyright and cohesion both).
- **Budgets (mid phone, 60 fps target, 30 floor):** <150 draw calls; instanced vegetation (thousands of instances, handful of calls); one 1024² shadow map; texture atlases ≤2048²; creature models 2–6k triangles, 2 LODs; total download target <25 MB, assets lazy-loaded by biome after first paint.
- **Animation:** procedural where possible (head bob, tail sway, breathing, leg cycles via simple IK-ish sine motion) over skeletal animation — cheaper to author, consistent, and charming at low-poly fidelity. Signature motions (frill display, tail club swing, head-butt) as authored keyframe clips per species, few and precious.
- **Pipeline:** placeholder-first. Phase 0–2 use colored primitives (a "Triceratops" is a box with a frill disc) so systems prove out before any art tokens are spent. Final models generated/built in batches once the species list and silhouettes are locked, reviewed in a lineup scene for consistency before integration.
- **UI:** modern, clean, a bit gamey (Akito's standard). HUD = contextual verb prompt + tiny clock/compass only. Journal and map are full-screen panels. PNG/ICO/Apple-touch favicons, manifest, install instructions in help, per the PWA standard.

---

## 10. Phased build plan

Token discipline: each phase is a bounded commission with exit criteria. No phase starts until Akito approves the previous phase's result. Placeholder art until Phase 3. Batch asset generation. Headless tests before live-browser checks (cheaper). This mirrors how the 33-game catalog was built without burning allowance.

### Phase 0 — Engine skeleton
Monorepo scaffold (pnpm workspaces), `engine-core` with Three.js renderer, heightmap terrain (one test valley), sky + day/night clock with phase events, player walk/run/crouch + collision, touch + keyboard/mouse input, PWA shell. Sandbox world with primitive trees.
**Exit:** walk the valley at dawn, noon, dusk, night on Akito's phone at smooth frame rate; clock drives light/fog; installable.

### Phase 1 — Entities and behaviors
`engine-entities`: species data loading, rhythm tables, state machines, herding/flocking, alarm propagation, predator patrols, simulation radius. Three placeholder species (herbivore herd, solitary predator, small flock) proving the range.
**Exit:** herd grazes, waters at noon, circles at night; predator patrols at dusk and the herd reacts; behaviors visibly follow the clock with zero game-specific code.

### Phase 2 — Naturalist plugin, journal, save
`plugin-naturalist` (observe/sketch/track/listen, journal UI, discoveries), `engine-state` dual-slot save with checksum/migration/export, `engine-ui` HUD/panels/map. Audio soundscape by phase/biome, positional calls.
**Exit:** observe a creature, unlock a journal entry, close the game, reopen mid-valley at the same time of day with progress intact; corrupt-slot recovery demonstrated in tests.

### Phase 3 — Hell Creek content
Real world data: biomes, POIs, 14 species with rhythms/calls/journal writing, final low-poly models in batches, audio pass. Writing is the long pole and the point — journal entries drafted and approved before integration.
**Exit:** full roster behaving on schedule, journal completable, first-five-minutes flow works for a first-timer (Kris/Alyssa test, age-appropriate), performance budgets met on phone.

### Phase 4 — Polish and ship
Weather v1 (rain/fog), field assignments (daily), ranks/unlocks, help/install section, favicons, SPEC.md in both repos, GitHub Pages (718labs) launch, landing-page card. Monetization decision (§12) applied.
**Exit:** live, verified in a real browser with Akito's exact input paths (touch and desktop), announced immediately on completion.

### Phase 5+ — Second world (proves the engine)
Myst-like island on `plugin-puzzle`, or creature game on `plugin-battle`. Whatever the second game needs from Hell Creek's code gets extracted into the engine then — not before. This phase is the reusability payoff and should not be pre-built.

---

## 11. Testing

- **Headless logic tests** (node, no renderer): rhythm table evaluation across phases; herd alarm propagation; save roundtrip, checksum failure, dual-slot recovery, migration chain; journal trigger conditions; plugin state-slice isolation; world/species JSON schema validation.
- **Deterministic simulation tests:** seeded RNG, fixed timestep option, so behavior tests are reproducible.
- **Live browser verification** before calling anything done: real input paths (touch drag, tap verbs, desktop mouse-look), phone-width layout, PWA install and offline resume, frame rate on a mid phone. If automation cannot prove it, say unproven — standing rule.
- **Content checks:** every species has a rhythm for all six phases, every journal trigger is reachable (behavior + phase combination actually occurs), every POI discoverable. A script audits the JSON so an unreachable discovery never ships.

---

## 12. Monetization and IP

**IP:** all original — species are real extinct animals (not ownable), but models, art, writing, names of places, and presentation are ours. No franchise names, art, or marketing comparisons ("Pokémon-like" never appears in public copy, same rule as Five Letters/Five Dice). Engine and worlds are ownable assets under Hikari Digital / 718labs as Akito decides.

**Monetization lens (who pays, for what, least-annoying):**
- **Ads-only MVP** (consistent with the games platform plan): banner below/after play sessions, never during exploration, no interstitials mid-session. A calm naturalist game tolerates a banner on the journal/map screens better than most.
- **World packs:** the engine makes new worlds cheap; additional worlds (Jurassic Morrison, Myst-like island, creature game) as paid unlocks or premium-tier content is the natural long-term model — pay for places, not power.
- **Premium subscription** later if the catalog grows: all worlds, no ads, field-assignment archive.
- **Never:** pay-to-win, energy timers, loot mechanics, ads during observation moments.
- Educational angle worth noting: a scientifically-grounded Hell Creek with real paleontology notes is licensable to museums/schools in a way a generic game is not. Not v1 revenue, but a real option the design should not foreclose — hence the fact-checked journal notes.

---

## 13. Open questions for Akito (with recommendations)

1. **Engine name.** Decided by Akito, Dec 28, 2026: **Terra Engine**. (Repo: `terra-engine`.) All other spec recommendations accepted by Akito the same day.
2. **Game name.** Recommendation: **Hell Creek** alone — evocative, searchable, honest. Alternatives: *The Last Valley*, *68 Million Years*, *Field Notes: Hell Creek*. My pick if a subtitle is wanted: *Hell Creek — A Naturalist's Journal*.
3. **Camera.** Recommendation: **third person** default (see your naturalist, better spatial awareness, kinder on phones, creature scale reads better) with a first-person **observe mode** when holding the observe verb (binocular framing). Pure first person is more immersive but worse for touch controls and motion sickness.
4. **Day length.** 20 real minutes proposed. Shorter (12) makes time-locked discoveries easier to chase; longer (30) is calmer. Recommendation: 20, with a "rest until dawn/dusk" option at camp so waiting is never dead time.
5. **Player character.** Visible naturalist (third person implies one) — customizable simple figure, or keep them abstract/hooded to avoid character-art cost? Recommendation: simple stylized figure, silhouette-first, no face detail.
6. **Failure/danger tone.** Knockdown-and-wake proposed, no death. Confirm this matches intent, especially with kids playing.
7. **Journal writing voice.** First-person field notes (a character) vs. neutral field-guide voice. Recommendation: first-person, wry and observant, with clearly separated real-science notes — it gives the game a narrator without cutscenes.
8. **Scope confirmation.** 14 species, 2×2 km, no combat, no weather in v1 (weather Phase 4). Confirm before Phase 0, because species count drives the art batch.
9. **Where it lives.** 718labs GitHub Pages like the other games, or held for the games platform/domain? Recommendation: build standalone, decide at Phase 4; engine repo separate either way.
10. **Second world.** Myst-like or creature game next? No decision needed now — but knowing the likely second world tells us what to keep clean during Hell Creek. Recommendation: Myst-like (smaller, proves puzzle plugin + node navigation, less art).

---

## Appendix A. Decisions locked Dec 28, 2026

- Reusable engine + plugin architecture; Hell Creek (Late Cretaceous) first; naturalist loop, no combat v1.
- Engine repo separate from game repos; pnpm workspaces; semver pinning; games mostly data.
- Day/night cycle core, ~20-minute days, species rhythm tables as data, time-dependent discovery.
- Three.js; client-only mobile-first PWA; touch + mouse/keyboard; dual-slot crash-proof silent autosave.
- Build for Hell Creek first; extract on second game. Design-first, placeholder art, batch assets (free allowance).
- Original IP only; monetization assessed per world; no pay-to-win/energy/loot.

## Appendix B. Glossary for this spec

- **Rhythm table:** per-species data mapping day phases to behaviors and places.
- **Verb:** a contextual player action registered by a plugin ("Observe the herd").
- **State slice:** the namespaced portion of the save file a plugin owns.
- **POI:** point of interest; discoverable named place.
- **Simulation radius:** distance within which creatures simulate fully; beyond it, groups move as schedule points.

## Controls research notes (Dec 28, 2026)

Conventions adopted from modern third-person games (Unity/Unreal templates,
Genshin Impact / ARK Mobile touch layouts):

- **Camera-relative movement is the modern default.** Tank controls were a
  fixed-camera workaround (Resident Evil/Tomb Raider era); with a free orbit
  camera they add a mental translation layer. WASD / left stick now move
  relative to the camera (W = away from camera, D = screen-right) and the
  character turns smoothly toward the move direction. This supersedes the
  Phase 0 tank scheme; Akito's rulings kept: character faces travel
  direction, free-look head-turn while walking, view eases back behind
  after a few seconds (gentle follow, orbit otherwise stays where put),
  V/double-tap reset.
- **Camera rig:** orbit + tilt by drag (right side on touch), wheel/pinch
  zoom, boom collision (pulls in before terrain, trunks, cave walls),
  closer boom underground, slope-following pitch.
- **Desktop:** WASD/arrows, mouse-drag orbit, wheel zoom, Shift run,
  Space jump, C crouch, L lamp, E interact, V reset view, ,/. look,
  R/F pitch.
- **Phone:** left virtual joystick (camera-relative), right-side drag
  camera, pinch zoom, buttons Jump / Run toggle / Crouch / Lamp, contextual
  Use button when an interactable is near.
- **Physics expectations:** gravity jump arc (weaker hop from water =
  buoyancy), step-up small ledges, slope slowdown + slide on too-steep
  ground, wade/swim with slowdown, push-through foliage slowdown, solid
  collision with slide-around, never die/drown (Akito's ruling).
- **Not adopted:** soft-lock/Z-targeting (no combat in v1; observe mode
  later), stamina (exploration game, no punishment meters).

Sources: Genshin Impact mobile layout (left joystick, drag camera, pinch
zoom, right-side jump/sprint buttons) — game8.co/games/Genshin-Impact/
archives/297508; camera history (tank controls as fixed-camera solution,
Mario 64 camera-relative convention, boom collision/damping) —
gamedev-canon.alekseiprikhodko.com/m03-cameras.html.

## Inventory / explorer gear (Dec 28, 2026)

Engine-level, data-driven: games define items in world data
(`world.items`: id, name, icon, key, slot, description); the engine owns
inventory state, hotbar (1-4 / tap), inventory panel (I / Gear button),
equipped-item visibility on the character, and use actions. Unlimited
carry for now (Akito ruling — no cap, no weight). Starter gear:
binoculars (B: zoom view + scout readout of named places/distance,
movement slows while glassing), camera (P: photograph into the journal),
field lamp (L, always visible in hand), journal (J: typed notes +
photo entries, persisted in the save; dictation later). Gear enables
exploration; nothing gates progress (no Zelda-style locks).
