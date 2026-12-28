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
  assert.ok(hf.heightAt(-980, -980) > 25);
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
  assert.equal(lim, 994);
  const hf = new Heightfield(world);
  assert.ok(hf.heightAt(994, 0) > 20, "bluffs high at boundary");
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
