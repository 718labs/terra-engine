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
