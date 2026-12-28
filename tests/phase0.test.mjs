import { test } from "node:test";
import assert from "node:assert/strict";
import { Clock, phaseForTime, formatTime } from "../packages/engine-core/src/clock.js";
import { Heightfield } from "../packages/engine-core/src/terrain.js";
import { SaveSystem, checksum } from "../packages/engine-state/src/index.js";
import { readFileSync } from "node:fs";

const world = JSON.parse(readFileSync(new URL("../../hell-creek/world/world.json", import.meta.url)));

test("phases across the day", () => {
  assert.equal(phaseForTime(0.26), "dawn");      // 6:14 AM
  assert.equal(phaseForTime(0.375), "morning");  // 9 AM
  assert.equal(phaseForTime(0.5), "noon");
  assert.equal(phaseForTime(0.65), "afternoon");
  assert.equal(phaseForTime(0.78), "dusk");      // 6:43 PM
  assert.equal(phaseForTime(0.95), "night");
  assert.equal(formatTime(0.5), "12:00 PM");
});

test("clock advances, fires phase and day events", () => {
  const c = new Clock({ dayLengthMinutes: 20, startTime: 0.30 });
  const seen = []; c.onPhaseChange(p => seen.push(p));
  c.update(20 * 60 * 0.35); // 0.30 -> 0.65, afternoon
  assert.equal(c.phase, "afternoon"); assert.ok(seen.includes("noon"));
  c.update(20 * 60); assert.equal(c.day, 2);
});

test("terrain deterministic, river below water, bluffs high", () => {
  const hf = new Heightfield(world);
  assert.equal(hf.heightAt(100, 200), hf.heightAt(100, 200));
  assert.ok(hf.heightAt(world.pointsOfInterest[0].x, world.pointsOfInterest[0].z) < hf.waterLevel + 1);
  assert.ok(hf.heightAt(-1480, -1480) > 25);
  const spawnH = hf.heightAt(world.spawn.x, world.spawn.z);
  assert.ok(spawnH > hf.waterLevel, `spawn above water (${spawnH})`);
});

test("dual-slot save roundtrip and corrupt recovery", () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  const s = new SaveSystem({ key: "t", storage });
  assert.equal(s.load(), null);
  assert.ok(s.save({ core: { pos: { x: 1, z: 2 } } }));
  assert.ok(s.save({ core: { pos: { x: 3, z: 4 } } }));
  assert.equal(s.load().core.pos.x, 3);
  // Corrupt active slot -> falls back to previous
  const active = store.get("t:active");
  store.set(`t:${active}`, store.get(`t:${active}`).replace("3", "9"));
  assert.equal(s.load().core.pos.x, 1);
  assert.ok(checksum("abc") !== checksum("abd"));
});

// Tank controls (Dec 28 2026 playtest): right must turn right, left left.
import { tankStep, angleLerp, wrapAngle } from "../packages/engine-core/src/controls.js";
test("tank controls: right turns toward screen-right, left toward screen-left", () => {
  // heading 0 faces +z, camera behind at -z looking +z; screen-right is -x.
  const right = tankStep(0, +1, 0.5);
  assert.ok(Math.sin(right) < 0, `right turn heads toward -x (sin=${Math.sin(right)})`);
  const left = tankStep(0, -1, 0.5);
  assert.ok(Math.sin(left) > 0, `left turn heads toward +x (sin=${Math.sin(left)})`);
  assert.equal(tankStep(1.2, 0, 0.5), 1.2);
  // camera re-align target wraps the short way
  assert.ok(Math.abs(wrapAngle(angleLerp(3.1, -3.1, 0.5) - Math.PI)) < 0.2 || Math.abs(angleLerp(3.1, -3.1, 0.5)) > 3);
});
test("world boundary clamp range inside terrain", () => {
  const lim = world.sizeMeters[0] / 2 - 30;
  assert.equal(lim, 1506); // 3x3 km world
  const hf = new Heightfield(world);
  assert.ok(hf.heightAt(1506, 0) > 20, "bluffs high at boundary");
});
import { waterMode, waterSpeedScale } from "../packages/engine-core/src/controls.js";
test("water: wade shallows, swim deep, slowdown", () => {
  assert.equal(waterMode(0), "dry");
  assert.equal(waterMode(0.6), "wade");
  assert.equal(waterMode(1.4), "swim"); // river center depth ~1.3-1.5
  assert.ok(waterSpeedScale(0.6) < 1 && waterSpeedScale(1.4) < waterSpeedScale(0.6));
});
import { slopeSpeedScale } from "../packages/engine-core/src/controls.js";
test("slope: climb slower, steep blocked, bluff grade climbable", () => {
  assert.equal(slopeSpeedScale(0), 1);
  assert.ok(slopeSpeedScale(0.5) > 0.5 && slopeSpeedScale(0.5) < 1);
  assert.equal(slopeSpeedScale(1.4), 0);
});

// World build-out (Dec 28 2026): creeks/lakes, clustered biomes, cave.
test("water network: creeks wade/swim, lake swim-deep, shores climbable", () => {
  const hf = new Heightfield(world);
  for (const creek of world.creeks) {
    const [x, z] = creek.points[2];
    assert.ok(hf.heightAt(x, z) < hf.waterLevel, `${creek.id} center wet (${hf.heightAt(x, z)})`);
  }
  const lake = world.lakes[0];
  assert.ok(hf.waterLevel - hf.heightAt(lake.x, lake.z) > 1.05, "lake center swim depth");
  const pond = world.lakes[1];
  assert.ok(hf.heightAt(pond.x, pond.z) < hf.waterLevel, "pond wet");
  // Shore grade from water edge outward stays walkable (no cliff ring).
  let prev = hf.heightAt(lake.x, lake.z + 90);
  for (let d = 100; d <= 170; d += 10) {
    const h = hf.heightAt(lake.x, lake.z + d);
    assert.ok((h - prev) / 10 < 0.6, `shore grade at ${d}m (${((h - prev) / 10).toFixed(2)})`);
    prev = h;
  }
});
test("biomes cluster: forest stands, open land, riparian corridors", () => {
  const hf = new Heightfield(world);
  const counts = {};
  for (let x = -950; x < 950; x += 25) for (let z = -950; z < 950; z += 25) {
    const b = hf.biomeAt(x, z); counts[b] = (counts[b] || 0) + 1;
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  assert.ok(counts.forest / total > 0.12 && counts.forest / total < 0.4, `forest share ${counts.forest / total}`);
  assert.ok(counts.floodplain / total > 0.15, "open grazing floodplain share");
  assert.ok(counts.swamp > 30, "swamp lowlands exist");
  assert.ok(counts.riparian > 100, "riparian corridors exist");
  // Density field actually varies (stands vs clearings), not uniform.
  let lo = 1, hi = 0;
  for (let x = -800; x < 800; x += 40) for (let z = -800; z < 800; z += 40) {
    const d = hf.forestDensityAt(x, z); lo = Math.min(lo, d); hi = Math.max(hi, d);
  }
  assert.ok(hi - lo > 0.55, `density range ${lo.toFixed(2)}..${hi.toFixed(2)}`);
});
test("cave floor flat, entrance approach level", () => {
  const hf = new Heightfield(world), cave = world.cave;
  assert.ok(Math.abs(hf.heightAt(cave.x, cave.z) - cave.floorY) < 0.05);
  assert.ok(Math.abs(hf.heightAt(cave.x, cave.entranceZ) - cave.floorY) < 0.05);
  assert.ok(hf.heightAt(cave.x, cave.entranceZ + 30) < cave.floorY + 2.5, "approach not a cliff");
});

// Dec 28 playtest: backwards character + lost player. Heading is the
// movement vector (sin,cos); spawn must face the main graze ground and
// several Triceratops groups must exist so the valley is findable.
test("fauna: multiple groups, main herd near spawn, spawn faces it", () => {
  assert.ok(world.fauna.length >= 4, "family groups + solitary adults");
  const total = world.fauna.reduce((a, f) => a + f.herd.length, 0);
  assert.ok(total >= 15, `total triceratops ${total}`);
  assert.ok(world.fauna.some(f => f.herd.length === 1), "solitary adult (fossil record)");
  const [gx, gz] = world.fauna[0].homeRange.graze;
  const d = Math.hypot(gx - world.spawn.x, gz - world.spawn.z);
  assert.ok(d < 170, `main graze ${Math.round(d)}m from spawn`);
  const h = world.spawn.heading * Math.PI / 180;
  const dot = Math.sin(h) * (gx - world.spawn.x) + Math.cos(h) * (gz - world.spawn.z);
  assert.ok(dot > 0.8 * d, "spawn heading points at graze ground");
  const hf = new Heightfield(world);
  for (const f of world.fauna) for (const k of ["graze","drink","rest","nest"]) {
    const [x, z] = f.homeRange[k];
    assert.ok(hf.heightAt(x, z) > hf.waterLevel - 2.2, `${f.label} ${k} not deep water`);
  }
});

test("roster: 18 species, 140+ individuals, spread across 3km world", () => {
  const species = new Set(world.fauna.map(f => f.species));
  assert.ok(species.size >= 18, `species ${species.size}`);
  const total = world.fauna.reduce((a, f) => a + f.herd.length, 0);
  assert.ok(total >= 140, `individuals ${total}`);
  for (const id of ["tyrannosaurus","edmontosaurus","ankylosaurus","pachycephalosaurus",
    "thescelosaurus","struthiomimus","leptoceratops","torosaurus","dakotaraptor",
    "acheroraptor","quetzalcoatlus","borealosuchus","basilemys","alphadon","avisaurus","gar","anzu"])
    assert.ok(species.has(id), id);
  const xs = world.fauna.map(f => f.homeRange.graze[0]), zs = world.fauna.map(f => f.homeRange.graze[1]);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 1800, "east-west spread");
  assert.ok(Math.max(...zs) - Math.min(...zs) >= 1800, "north-south spread");
  assert.deepEqual(world.sizeMeters, [3072, 3072]);
});
