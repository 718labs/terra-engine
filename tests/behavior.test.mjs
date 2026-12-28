import { test } from "node:test";
import assert from "node:assert/strict";
import { createBrain, stepGroup, turnToward, wrapAngle, turnRateFor }
  from "../packages/engine-entities/src/index.js";

const SP = { len: 8.5, speed: 1.35 }; // Triceratops-sized
function herd() {
  const ages = ["adult","adult","adult","adult","juvenile","juvenile","baby","baby","baby"];
  return ages.map((age, i) => {
    const ring = 16.6 * (age === "adult" ? 1 : age === "juvenile" ? 0.6 : 0.35);
    const slot = i / ages.length * Math.PI * 2;
    return { age, slot, ring, motherIdx: age === "adult" ? -1 : i % 4,
      pos: { x: Math.sin(slot) * ring, z: Math.cos(slot) * ring },
      heading: i * 0.7, speed: 0, brain: createBrain(i + 3, age) };
  });
}
function run(members, ctx, seconds, dt = 1/30) {
  let still = 0, frames = 0, headVar = 0, maxRate = 0, maxDist = 0;
  const prev = members.map(m => m.heading);
  for (let t = 0; t < seconds; t += dt) {
    stepGroup(members, { dt, player: { x: 400, z: 400 }, alarm: 0, sp: SP, ...ctx });
    members.forEach((m, i) => {
      const dh = Math.abs(wrapAngle(m.heading - prev[i])); prev[i] = m.heading;
      headVar += dh; maxRate = Math.max(maxRate, dh / dt);
      if (m.speed < 0.05) still++;
      maxDist = Math.max(maxDist, Math.hypot(m.pos.x - ctx.anchor.x, m.pos.z - ctx.anchor.z));
      frames++;
    });
  }
  return { stillFrac: still / frames, headVarPerSec: headVar / seconds / members.length,
    maxRate, maxDist };
}

test("graze: animals mostly stand still, headings barely move, no spinning", () => {
  const m = herd();
  const r = run(m, { behavior: "graze", anchor: { x: 0, z: 0 } }, 180);
  console.log("graze metrics", r);
  assert.ok(r.stillFrac > 0.72, `still ${(r.stillFrac*100).toFixed(0)}% of graze time`);
  assert.ok(r.headVarPerSec < 0.06, `heading variation ${r.headVarPerSec.toFixed(3)} rad/s avg`);
  assert.ok(r.maxRate <= turnRateFor(SP, "baby") * 1.9 + 0.01, `max turn rate ${r.maxRate}`);
  assert.ok(r.maxDist < 34, `cohesion: max ${r.maxDist.toFixed(1)}m from anchor`);
});

test("rest: near-total stillness", () => {
  const r = run(herd(), { behavior: "rest", anchor: { x: 0, z: 0 } }, 120);
  console.log("rest metrics", r);
  assert.ok(r.stillFrac > 0.9, `still ${(r.stillFrac*100).toFixed(0)}%`);
});

test("travel: herd walks purposefully to a new anchor and settles", () => {
  const m = herd(); const anchor = { x: 0, z: 0 };
  for (let t = 0; t < 90; t += 1/30) { // anchor ambles 70m east, then stops
    if (anchor.x < 70) anchor.x += 0.75 / 30;
    stepGroup(m, { dt: 1/30, behavior: "move-to", anchor, anchorMoving: anchor.x < 70,
      player: { x: 400, z: 400 }, alarm: 0, sp: SP });
  }
  const cx = m.reduce((s, x) => s + x.pos.x, 0) / m.length;
  const spread = Math.max(...m.map(x => Math.hypot(x.pos.x - anchor.x, x.pos.z - anchor.z)));
  console.log("travel centroid x", cx.toFixed(1), "spread", spread.toFixed(1),
    "speeds", m.map(x => x.speed.toFixed(2)).join(","));
  assert.ok(cx > 48, `centroid followed anchor (x=${cx.toFixed(1)})`);
  assert.ok(spread < 36, `formation held (spread ${spread.toFixed(1)}m)`);
});

test("alert: adults face player, young shelter; flee species bolt away", () => {
  const m = herd();
  for (let t = 0; t < 8; t += 1/30)
    stepGroup(m, { dt: 1/30, behavior: "graze", anchor: { x: 0, z: 0 },
      player: { x: 0, z: -30 }, alarm: 0.9, sp: SP });
  const adult = m[0]; // player due -z of group: facing = headingFor(0,-d)=0
  assert.ok(Math.abs(wrapAngle(adult.heading)) < 0.6, `adult faces threat (${adult.heading.toFixed(2)})`);
  const f = herd(); const before = Math.hypot(f[0].pos.x, f[0].pos.z + 20);
  for (let t = 0; t < 6; t += 1/30)
    stepGroup(f, { dt: 1/30, behavior: "graze", anchor: { x: 0, z: 0 },
      player: { x: 0, z: -20 }, alarm: 0.95, sp: { len: 12, speed: 1.7, flee: true } });
  const after = Math.hypot(f[0].pos.x, f[0].pos.z + 20);
  assert.ok(after > before + 8, `fled ${before.toFixed(0)}m -> ${after.toFixed(0)}m from player`);
});

test("turnToward caps rotation rate for big animals", () => {
  let h = 0; const dt = 1/30;
  for (let i = 0; i < 30; i++) h = turnToward(h, Math.PI, turnRateFor(SP, "adult"), dt);
  assert.ok(Math.abs(h) <= turnRateFor(SP, "adult") + 0.01, `1s turn ${h.toFixed(2)} rad`);
  assert.ok(turnRateFor(SP, "adult") < 0.35, "8.5m animal turns slowly");
});

// --- hc00011: hard no-spin invariant, every species, every state ---
const ROSTER = [
  ["triceratops",8.5,1.35,{}],["torosaurus",8.8,1.3,{}],["leptoceratops",2,1.6,{flee:true}],
  ["edmontosaurus",12,1.7,{flee:true}],["ankylosaurus",7.5,0.8,{}],
  ["pachycephalosaurus",4.5,2,{flee:true}],["thescelosaurus",3.4,2.6,{flee:true}],
  ["struthiomimus",4.2,3.4,{flee:true}],["anzu",3.5,2.2,{flee:true}],
  ["tyrannosaurus",12,1.9,{predator:true}],["dakotaraptor",5.5,3,{predator:true}],
  ["acheroraptor",2.3,3.2,{predator:true}],["quetzalcoatlus",6,2.4,{soar:true}],
  ["borealosuchus",3.2,0.7,{aquatic:true}],["basilemys",1.5,0.35,{}],
  ["alphadon",0.5,1.8,{flee:true}],["avisaurus",0.9,4.5,{flock:true}],
  ["gar",1.2,1.2,{aquatic:true}],
];
function group(sp, n = 6) {
  const ages = ["adult","adult","adult","juvenile","baby","baby"];
  return ages.slice(0, n).map((age, i) => {
    const ring = Math.max(2.2, Math.min(27, sp.len * 1.95)) * (age === "adult" ? 1 : age === "juvenile" ? 0.6 : 0.35);
    const slot = i / n * Math.PI * 2;
    return { age, slot, ring, motherIdx: age === "adult" ? -1 : i % 3,
      pos: { x: Math.sin(slot) * ring, z: Math.cos(slot) * ring },
      heading: i * 1.1, speed: 0, brain: createBrain(i + 11, age) };
  });
}
test("invariant: stationary animals never rotate (all species x states)", () => {
  const dt = 1 / 30;
  for (const [id, len, speed, extra] of ROSTER) {
    const sp = { len, speed, ...extra };
    for (const behavior of ["graze", "drink", "rest", "move-to"]) {
      const m = group(sp);
      for (let t = 0; t < 90; t += dt) {
        const prev = m.map(x => ({ h: x.heading, x: x.pos.x, z: x.pos.z }));
        // Player circles close by: worst case for alert/display turning.
        const player = { x: Math.cos(t * 0.5) * 14, z: Math.sin(t * 0.5) * 14 };
        stepGroup(m, { dt, behavior, anchor: { x: 0, z: 0 }, anchorMoving: behavior === "move-to" && t < 20,
          player, alarm: t > 30 && t < 60 ? 0.6 : 0, sp,
          waterPoint: { x: 30, z: 0 },
          terrain: { heightAt: (x) => x > 18 ? 0 : 6, waterLevel: 2.2 } });
        m.forEach((x, i) => {
          const moved = Math.hypot(x.pos.x - prev[i].x, x.pos.z - prev[i].z) / dt;
          const dh = Math.abs(wrapAngle(x.heading - prev[i].h));
          if (moved < 0.06 && !x.turning)
            assert.equal(dh, 0, `${id}/${behavior} rotated in place dh=${dh} t=${t.toFixed(1)}`);
          if (x.turning)
            assert.ok(dh <= 0.17 * dt + 1e-9, `${id}/${behavior} deliberate turn too fast ${dh / dt} rad/s`);
          if (!sp.aquatic && !sp.soar && !sp.flock)
            assert.ok(x.pos.x <= 18.01 || prev[i].x > 18, `${id}/${behavior} entered deep water x=${x.pos.x}`);
        });
      }
    }
  }
});
test("drink: herd stops at bank, heads down, headings frozen; evening rest on land", () => {
  const dt = 1 / 30, sp = { len: 12, speed: 1.7, flee: true }; // Edmontosaurus
  const m = group(sp, 6); m.forEach(x => x.pos.x -= 12); // start on land, west of bank
  const terrain = { heightAt: (x) => x > 18 ? 0 : 6, waterLevel: 2.2 };
  // Noon drink at bank anchor (12,0), water at (30,0); then dusk move-to rest (-60,40).
  let lastHead = null, drinkStill = 0, drinkFrames = 0;
  for (let t = 0; t < 240; t += dt) {
    const phase = t < 120 ? "drink" : t < 180 ? "move-to" : "rest";
    const anchor = phase === "drink" ? { x: 12, z: 0 } : { x: -60, z: 40 };
    stepGroup(m, { dt, behavior: phase, anchor, anchorMoving: phase === "move-to",
      player: { x: 300, z: 300 }, alarm: 0, sp, waterPoint: { x: 30, z: 0 }, terrain });
    if (t > 90 && t < 120) { // settled drinking window
      drinkFrames++;
      if (m.every(x => x.speed < 0.05 && x.state === "drink" && x.headTarget === 1)) drinkStill++;
      const hs = m.map(x => x.heading);
      if (lastHead) hs.forEach((h, i) =>
        assert.ok(Math.abs(wrapAngle(h - lastHead[i])) < 0.001, "heading moved while drinking"));
      lastHead = hs;
    }
    for (const x of m) assert.ok(x.pos.x <= 18.01, `in deep water x=${x.pos.x} t=${t}`);
  }
  assert.ok(drinkStill / drinkFrames > 0.9, `settled drinking ${(drinkStill / drinkFrames * 100).toFixed(0)}%`);
  const cx = m.reduce((a, x) => a + x.pos.x, 0) / m.length;
  assert.ok(cx < -25, `evening rest reached land anchor, centroid x=${cx.toFixed(0)}`);
});

// Akito hc00016: no animal may move backwards or jitter through random
// headings, any species size or age. Velocity must align with facing
// (front -Z: forward = (-sin h, -cos h)) whenever the animal moves.
test("heading vs velocity: every size/age faces its direction of travel", () => {
  for (const sp of [{ len: 2.0, speed: 1.6, flee: true },   // Leptoceratops-sized
                    { len: 3.0, speed: 1.8, flee: true },   // Thescelosaurus-sized
                    { len: 8.5, speed: 1.35 },              // Triceratops-sized
                    { len: 12, speed: 1.5, predator: true }]) {
    for (const ctx of [
      { behavior: "graze", anchor: { x: 0, z: 0 }, anchorMoving: false, alarm: 0 },
      { behavior: "graze", anchor: { x: 60, z: -40 }, anchorMoving: true, alarm: 0 },
      { behavior: "graze", anchor: { x: 0, z: 0 }, anchorMoving: false, alarm: 0.9 },
      { behavior: "rest", anchor: { x: 30, z: 30 }, anchorMoving: false, alarm: 0 },
    ]) {
      const members = herd();
      let moving = 0;
      for (let t = 0; t < 90; t += 1 / 30) {
        const prev = members.map(m => ({ x: m.pos.x, z: m.pos.z }));
        stepGroup(members, { dt: 1 / 30, player: { x: 6, z: 6 }, sp, ...ctx });
        members.forEach((m, i) => {
          const vx = m.pos.x - prev[i].x, vz = m.pos.z - prev[i].z;
          const vm = Math.hypot(vx, vz);
          if (vm > 0.004) {
            moving++;
            const dot = (-Math.sin(m.heading) * vx - Math.cos(m.heading) * vz) / vm;
            assert.ok(dot > 0.98,
              `len=${sp.len} behavior=${ctx.behavior} alarm=${ctx.alarm} age=${m.age} dot=${dot.toFixed(3)}`);
          }
        });
      }
      assert.ok(moving > 50, `animals actually moved (len=${sp.len})`);
    }
  }
});
