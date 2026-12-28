// Phase 1 entities: species data, rhythm tables, herd composition.
// Build for Hell Creek first, extract on second game (spec §1.4).
// Behavior claims are research-based where evidence exists and labelled
// inference where it does not — see hell-creek/RESEARCH.md.
export const BEHAVIORS = ["idle","graze","forage","drink","move-to","rest","flee","threaten","display","hunt","follow-group","bathe","soar","roost"];
export function rhythmFor(species, phase) {
  return (species.rhythm || []).find(r => r.phase === phase) || { behavior: "idle" };
}

export const SPECIES = {
  triceratops: {
    id: "triceratops",
    name: "Triceratops",
    latin: "Triceratops horridus",
    diet: "Low browser: beak crops tough stems, dental batteries shear fibrous plants (palms, cycads, ferns, angiosperm shrubs) at 0.5–1.5 m.",
    temperament: "Calm megaherbivore; adults mostly found alone, young may have grouped — a small family group is our labelled inference, not a proven permanent herd.",
    defense: "Horns/frill primarily display, species recognition and rival contests (healed horn lesions); secondarily defense — head lowered, horns forward.",
    // Daily rhythm (inference from megaherbivore analogues; no direct
    // fossil evidence for time-of-day behavior).
    rhythm: [
      { phase: "dawn",      behavior: "graze", place: "graze" },
      { phase: "morning",   behavior: "graze", place: "graze" },
      { phase: "noon",      behavior: "drink", place: "drink" },
      { phase: "afternoon", behavior: "graze", place: "nest" },
      { phase: "dusk",      behavior: "move-to", place: "rest" },
      { phase: "night",     behavior: "rest",  place: "rest" },
    ],
    // Age classes from the skull growth series: babies stub horns/small
    // frill, juveniles brow horns curve backward, adults forward.
    ages: {
      adult:    { scale: 1.0,  lengthM: 8.5, horn: "forward", radius: 2.6, speed: 1.35 },
      juvenile: { scale: 0.55, lengthM: 4.6, horn: "backward", radius: 1.6, speed: 1.5 },
      baby:     { scale: 0.28, lengthM: 2.3, horn: "stub", radius: 0.9, speed: 1.7 },
    },
    herd: ["adult","adult","adult","adult","juvenile","juvenile","baby","baby","baby"],
  },
};

// ---------------------------------------------------------------------------
// Behavior intelligence (Dec 28 2026 playtest: "spinning around mindlessly").
// Root cause of the old motion: every animal chased a continuously orbiting
// ring slot, so it never arrived, never stood still, and its heading chased
// a moving target forever. This core replaces that with purpose:
//   feed   stand at a patch, head down chewing a long while, lift to scan,
//          occasionally step a few metres to a new patch, sometimes socialise
//   rest   stand still, low head, rare look/shift; young settle by mother
//   travel walk to a fixed formation offset: arrive/slow, turn-rate limits
//          by body size, light separation/alignment/cohesion
//   alert  adults face the threat (turn-limited), young move to mother/centre
//   flee   skittish species run away together, then settle
//   stalk  predators approach slowly, pause and watch, circle at distance
//   social juveniles play-chase, adults nuzzle / display, then resume feeding
// Heading only ever changes through turnToward() at a capped rate, and a
// feeding/resting animal's body heading is frozen (only its head moves).
// Pure logic, no THREE: members are {pos:{x,z}, heading, speed, age, slot,
// ring, motherIdx, brain}. Heading convention matches the models (front -Z):
// forward = (-sin h, -cos h), headingFor(dx,dz) = atan2(-dx,-dz).
export const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));
export const headingFor = (dx, dz) => Math.atan2(-dx, -dz);
export function turnToward(heading, desired, maxRate, dt) {
  const d = wrapAngle(desired - heading), step = maxRate * dt;
  return heading + Math.max(-step, Math.min(step, d));
}
export function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export function turnRateFor(sp, age, fleeing = false) {
  const base = clamp(2.4 / Math.max(0.5, sp?.len || 4), 0.26, 1.05);
  return base * (age === "baby" ? 1.5 : age === "juvenile" ? 1.25 : 1) * (fleeing ? 2.7 : 1);
}
export function createBrain(seed, age) {
  const rand = mulberry32(Math.floor(seed * 2654435761) + 97);
  return { rand, mode: null, state: "settle", t: 0, dur: 1 + rand() * 3,
    tx: null, tz: null, patchAnchor: null, head: 0, lookYaw: 0, flick: 0,
    flickT: 2 + rand() * 6, socialIdx: -1, orbit: rand() * Math.PI * 2,
    chewPhase: rand() * Math.PI * 2 };
}
function pickPatch(m, members, anchor, sp) {
  const b = m.brain, mother = m.motherIdx >= 0 ? members[m.motherIdx] : null;
  const young = m.age !== "adult" && mother;
  const cx = young ? mother.pos.x : anchor.x, cz = young ? mother.pos.z : anchor.z;
  const R = young ? Math.max(4, m.ring + 3) : Math.max(3, m.ring);
  let best = null, bestScore = -1;
  for (let i = 0; i < 7; i++) {
    const a = b.rand() * Math.PI * 2, r = R * (0.35 + b.rand() * 0.75);
    // Blend anchor patch with a short step from where the animal stands.
    const x = (cx + Math.cos(a) * r) * 0.45 + (m.pos.x + Math.cos(a) * (3 + b.rand() * 6)) * 0.55;
    const z = (cz + Math.sin(a) * r) * 0.45 + (m.pos.z + Math.sin(a) * (3 + b.rand() * 6)) * 0.55;
    let nearest = 1e9;
    for (const o of members) if (o !== m)
      nearest = Math.min(nearest, Math.hypot(x - o.pos.x, z - o.pos.z));
    const score = Math.min(nearest, (sp.len || 4) * 1.6) - Math.hypot(x - m.pos.x, z - m.pos.z) * 0.08;
    if (score > bestScore) { bestScore = score; best = { x, z }; }
  }
  b.tx = best.x; b.tz = best.z; b.patchAnchor = { x: anchor.x, z: anchor.z };
}
// Steer toward a point: turn-rate limited, speed eases with distance and
// with how aligned the body is (turn first, then walk). Returns distance.
let _ctx = null; // stepGroup context (terrain/water) for moveToward
function moveToward(m, members, tx, tz, maxSpeed, dt, sp, arriveR = 1.2, fleeing = false) {
  const dx = tx - m.pos.x, dz = tz - m.pos.z, dist = Math.hypot(dx, dz);
  const px = m.pos.x, pz = m.pos.z;
  // Separation: steer away from neighbours that are too close (light boids).
  let sx = 0, sz = 0;
  const sepR = Math.max(1.6, (sp.len || 4) * 0.85);
  for (const o of members) {
    if (o === m) continue;
    const ox = m.pos.x - o.pos.x, oz = m.pos.z - o.pos.z, od = Math.hypot(ox, oz);
    if (od > 0.01 && od < sepR) { const w = (sepR - od) / sepR; sx += ox / od * w; sz += oz / od * w; }
  }
  const gx = dist > 0.01 ? dx / dist : 0, gz = dist > 0.01 ? dz / dist : 0;
  // Separation must never steer a stationary animal in a circle: it only
  // bends the path while the animal is genuinely walking somewhere.
  const sepW = dist > arriveR * 1.6 ? 0.9 : 0;
  const desired = headingFor(gx + sx * sepW, gz + sz * sepW);
  // HARD INVARIANT (Akito, hc00010: still spinning at the river): heading
  // turns in proportion to walking. At the target / barely moving, the
  // body does not rotate at all — deliberate turns go through
  // deliberateTurn() at a slow capped rate with stepping feet.
  const walkK = clamp(dist / (arriveR * 3), 0, 1) * clamp(m.speed / 0.30, 0, 1);
  if (dist > arriveR * 0.8)
    m.heading = turnToward(m.heading, desired, turnRateFor(sp, m.age, fleeing) * walkK, dt);
  const align = Math.max(0, Math.cos(wrapAngle(desired - m.heading)));
  const targetSpeed = dist < arriveR ? 0
    : maxSpeed * clamp(dist / (arriveR * 4), 0.18, 1) * (0.25 + 0.75 * align);
  const accel = fleeing ? 3.2 : 0.75;
  m.speed += clamp(targetSpeed - m.speed, -accel * dt, accel * dt);
  if (m.speed < 0.015 && targetSpeed === 0) m.speed = 0;
  m.pos.x += -Math.sin(m.heading) * m.speed * dt;
  m.pos.z += -Math.cos(m.heading) * m.speed * dt;
  // Land animals do not swim: never step into deep water (wading edge ok).
  const ter = _ctx?.terrain;
  if (ter && !sp.aquatic && !sp.soar && !sp.flock &&
      ter.heightAt(m.pos.x, m.pos.z) < ter.waterLevel - 0.35 &&
      ter.heightAt(px, pz) >= ter.waterLevel - 0.35) {
    m.pos.x = px; m.pos.z = pz; m.speed = 0;
  }
  return dist;
}
// Slow deliberate turn (face threat / rival / water) with stepping feet.
// This is the ONLY way a stationary animal's heading may change.
function deliberateTurn(m, desired, dt, sp) {
  const diff = Math.abs(wrapAngle(desired - m.heading));
  m.turning = diff > 0.04 ? 1 : 0;
  if (m.turning)
    m.heading = turnToward(m.heading, desired,
      Math.min(0.12, turnRateFor(sp, m.age) * 0.42), dt);
}
function standStill(m, dt) { // body frozen; only head/breathing move
  m.speed = Math.max(0, m.speed - 1.4 * dt);
  if (m.speed > 0) { m.pos.x += -Math.sin(m.heading) * m.speed * dt;
    m.pos.z += -Math.cos(m.heading) * m.speed * dt; }
}
function enterFeed(m, members, anchor, sp, behavior) {
  const b = m.brain;
  if (b.tx == null) { // spawn already settled at a patch, mid-chew
    b.tx = m.pos.x; b.tz = m.pos.z; b.patchAnchor = { x: anchor.x, z: anchor.z };
    b.state = "chew"; b.t = b.rand() * 6; b.dur = chewDur(m, sp, behavior); return;
  }
  if (!b.patchAnchor ||
      Math.hypot(anchor.x - b.patchAnchor.x, anchor.z - b.patchAnchor.z) > 14)
    pickPatch(m, members, anchor, sp);
  b.state = Math.hypot(b.tx - m.pos.x, b.tz - m.pos.z) > 2.2 ? "step" : "chew";
  b.t = 0; b.dur = chewDur(m, sp, behavior);
}
const chewDur = (m, sp, behavior) =>
  (behavior === "drink" ? 6 : 11) + m.brain.rand() * (behavior === "drink" ? 6 : 12)
  + Math.min(6, (sp.len || 4) * 0.5); // big animals feed longer in one spot

export function stepGroup(members, ctx) {
  _ctx = ctx;
  const { dt, behavior, anchor, player, alarm, sp } = ctx;
  const anchorMoving = !!ctx.anchorMoving;
  let mode;
  if (alarm > 0.55 && sp.flee) mode = "flee";
  else if (alarm > 0.5 && sp.predator) mode = "stalk";
  else if (alarm > 0.45) mode = "alert";
  else if (behavior === "soar") mode = "soar";
  else if (anchorMoving || behavior === "move-to" || behavior === "patrol") mode = "travel";
  else if (behavior === "drink" && !sp.aquatic) mode = "drink";
  else if (behavior === "rest" || behavior === "roost") mode = "rest";
  else mode = "feed";
  const baseSpeed = sp.speed || 1.4;
  // Alignment reference for travelling groups (average heading vector).
  let ax = 0, az = 0;
  for (const m of members) { ax += -Math.sin(m.heading); az += -Math.cos(m.heading); }

  members.forEach((m, idx) => {
    const b = m.brain; if (!b) return;
    const prevHeading = m.heading, prevX = m.pos.x, prevZ = m.pos.z;
    m.turning = 0;
    b.t += dt;
    // Micro idle: occasional head flick, decaying.
    b.flickT -= dt;
    if (b.flickT < 0) { b.flick = 1; b.flickT = 3 + b.rand() * 8; }
    b.flick = Math.max(0, b.flick - dt * 3);
    if (b.mode !== mode) {
      b.mode = mode; b.t = 0;
      if (mode === "feed") enterFeed(m, members, anchor, sp, behavior);
      else if (mode === "rest") { b.state = "rest"; b.dur = 20 + b.rand() * 30; }
      else { b.state = mode; b.dur = 999; }
    }
    const mother = m.motherIdx >= 0 ? members[m.motherIdx] : null;
    const pDist = Math.hypot(player.x - m.pos.x, player.z - m.pos.z);
    b.head = 0; b.lookYaw *= Math.max(0, 1 - dt * 2);

    if (mode === "soar") {
      // Fly place to place: formation slot around the moving anchor
      // (engine routes it between home points). No orbiting/bobbing.
      const tx = anchor.x + Math.sin(m.slot) * m.ring * 0.7;
      const tz = anchor.z + Math.cos(m.slot) * m.ring * 0.7;
      b.state = "soar";
      moveToward(m, members, tx, tz, baseSpeed * 2.6, dt, sp, 2.5);
      if (m.speed < baseSpeed * 0.8) m.speed = baseSpeed * 0.8; // stay airborne
    } else if (mode === "flee") {
      const away = Math.atan2(m.pos.x - player.x, m.pos.z - player.z);
      const tx = m.pos.x + Math.sin(away) * 46 + Math.cos(m.slot) * m.ring * 0.4;
      const tz = m.pos.z + Math.cos(away) * 46 + Math.sin(m.slot) * m.ring * 0.4;
      moveToward(m, members, tx, tz, baseSpeed * 2.6, dt, sp, 3, true);
    } else if (mode === "stalk") {
      if (pDist > 17) { b.state = "stalk";
        moveToward(m, members, player.x, player.z, baseSpeed * 0.55, dt, sp, 15); }
      else { b.state = "watch"; standStill(m, dt);
        deliberateTurn(m, headingFor(player.x - m.pos.x, player.z - m.pos.z), dt, sp); }
      b.head = 0.15;
    } else if (mode === "alert") {
      if (m.age === "adult" || !mother) {
        standStill(m, dt);
        deliberateTurn(m, headingFor(player.x - m.pos.x, player.z - m.pos.z), dt, sp);
      } else { // young shelter by mother / group centre, then stand
        const tx = mother ? mother.pos.x + Math.cos(m.slot) * 3.5 : anchor.x;
        const tz = mother ? mother.pos.z + Math.sin(m.slot) * 3.5 : anchor.z;
        if (moveToward(m, members, tx, tz, baseSpeed * 1.5, dt, sp, 1.6) < 1.8) standStill(m, dt);
      }
      b.head = 0;
    } else if (mode === "travel") {
      // Predators pause to watch while patrolling; prey keep formation.
      if (sp.predator && b.state !== "watch" && b.t > 14 + (idx * 7) % 11) { b.state = "watch"; b.t = 0; b.dur = 4 + b.rand() * 5; }
      if (b.state === "watch") {
        standStill(m, dt); b.head = 0.1;
        if (b.t > b.dur) { b.state = "travel"; b.t = 0; }
      } else {
        const tx = anchor.x + Math.sin(m.slot) * m.ring;
        const tz = anchor.z + Math.cos(m.slot) * m.ring;
        // Blend slot-seeking with group alignment so the herd flows.
        const d = Math.hypot(tx - m.pos.x, tz - m.pos.z);
        const bx = d > 0.1 ? tx + ax * 1.6 : tx, bz = d > 0.1 ? tz + az * 1.6 : tz;
        moveToward(m, members, bx, bz, baseSpeed * (m.age === "adult" ? 1.05 : 1.3), dt, sp,
          Math.max(1.4, (sp.len || 4) * 0.35));
        if (d < Math.max(1.6, (sp.len || 4) * 0.4)) standStill(m, dt);
      }
    } else if (mode === "rest") {
      const young = mother && m.age !== "adult";
      const home = young ? mother.pos : anchor;
      const rr = young ? Math.min(3.2, m.ring * 0.5) : m.ring * 0.8; // young settle beside mother
      const tx = home.x + Math.sin(m.slot) * rr;
      const tz = home.z + Math.cos(m.slot) * rr;
      if (Math.hypot(tx - m.pos.x, tz - m.pos.z) > Math.max(4, (sp.len || 4) * 1.15))
        moveToward(m, members, tx, tz, baseSpeed * 0.5, dt, sp, 1.6);
      else standStill(m, dt);
      b.head = 0.28;
      if (b.t > b.dur) { b.t = 0; b.dur = 20 + b.rand() * 30; b.flick = 1; }
    } else if (mode === "drink") {
      // Drink = stop at the bank, head down, tiny movement only. No patch
      // stepping, no socialising, no scanning rotation, no river spinning.
      // Anchor is the bank point (engine); waterPoint is the water itself.
      const wp = ctx.waterPoint || anchor;
      const wdx = wp.x - anchor.x, wdz = wp.z - anchor.z, wd = Math.hypot(wdx, wdz) || 1;
      const perpX = -wdz / wd, perpZ = wdx / wd;
      const spacing = Math.max(2.2, (sp.len || 4) * 0.85);
      const along = (idx - (members.length - 1) / 2) * spacing;
      const back = m.age === "adult" ? 0 : spacing * 0.9; // young drink behind adults
      const tx = anchor.x + perpX * along - (wdx / wd) * back;
      const tz = anchor.z + perpZ * along - (wdz / wd) * back;
      const d = Math.hypot(tx - m.pos.x, tz - m.pos.z);
      if (d > Math.max(1.6, (sp.len || 4) * 0.35)) {
        b.state = "to-water"; b.head = 0.15;
        moveToward(m, members, tx, tz, baseSpeed * 0.6, dt, sp, 1.2);
      } else {
        standStill(m, dt); b.state = "drink";
        deliberateTurn(m, headingFor(wp.x - m.pos.x, wp.z - m.pos.z), dt, sp);
        b.head = m.turning ? 0.35 : 1; b.lookYaw = 0;
      }
    } else { // feed: chew / scan / step / social — the heart of it
      if (b.state === "chew") {
        standStill(m, dt); b.head = (sp.predator || sp.aquatic) ? 0.12 : 1;
        if (b.t > b.dur) { b.state = "scan"; b.t = 0; b.dur = 2 + b.rand() * 3.5; }
      } else if (b.state === "scan") {
        standStill(m, dt); b.head = 0;
        // Look around slowly; glance at a nearby player, then resume.
        b.lookYaw = Math.sin(b.t * 0.4 + b.chewPhase) * 0.34;
        if (pDist < 38 && alarm > 0.12)
          b.lookYaw = clamp(wrapAngle(headingFor(player.x - m.pos.x, player.z - m.pos.z) - m.heading), -0.65, 0.65);
        if (b.t > b.dur) {
          const r = b.rand();
          if (r < 0.74) { b.state = "chew"; b.t = 0; b.dur = chewDur(m, sp, behavior); }
          else if (r < 0.93 || members.length < 2) {
            pickPatch(m, members, anchor, sp); b.state = "step"; b.t = 0; b.dur = 30;
          } else { // social: play (young) / nuzzle or display (adult)
            b.socialIdx = Math.floor(b.rand() * members.length);
            if (b.socialIdx === idx) b.socialIdx = (idx + 1) % members.length;
            b.state = m.age === "adult" ? (b.rand() < 0.5 ? "nuzzle" : "display") : "play";
            b.t = 0; b.dur = b.state === "play" ? 9 : 16;
          }
        }
      } else if (b.state === "step") {
        const d = moveToward(m, members, b.tx, b.tz, baseSpeed * 0.55, dt, sp, 1.1);
        b.head = 0.25;
        if ((d < 1.3 && m.speed < 0.12) || b.t > b.dur) {
          b.state = "chew"; b.t = 0; b.dur = chewDur(m, sp, behavior);
        }
      } else if (b.state === "play") { // juvenile chase arc toward a sibling
        const o = members[b.socialIdx] || m;
        const tx = o.pos.x + Math.cos(b.chewPhase + b.t * 0.7) * 4.5;
        const tz = o.pos.z + Math.sin(b.chewPhase + b.t * 0.7) * 4.5;
        moveToward(m, members, tx, tz, baseSpeed * 1.7, dt, sp, 1.4);
        if (b.t > b.dur) enterFeed(m, members, anchor, sp, behavior);
      } else if (b.state === "nuzzle") {
        const o = members[b.socialIdx] || m;
        const side = idx % 2 ? 1 : -1;
        const tx = o.pos.x + Math.cos(o.heading) * side * (sp.len || 4) * 0.55;
        const tz = o.pos.z - Math.sin(o.heading) * side * (sp.len || 4) * 0.55;
        const d = moveToward(m, members, tx, tz, baseSpeed * 0.5, dt, sp, 1.2);
        if (d < 2.4) { standStill(m, dt); b.head = 0.45;
          deliberateTurn(m, headingFor(o.pos.x - m.pos.x, o.pos.z - m.pos.z), dt, sp); }
        if (b.t > b.dur) enterFeed(m, members, anchor, sp, behavior);
      } else if (b.state === "display") { // stand tall, slow turn to face a rival
        standStill(m, dt); b.head = -0.15;
        const o = members[b.socialIdx];
        if (o) deliberateTurn(m, headingFor(o.pos.x - m.pos.x, o.pos.z - m.pos.z), dt, sp);
        if (b.t > 7) enterFeed(m, members, anchor, sp, behavior);
      } else enterFeed(m, members, anchor, sp, behavior);
    }
    // Invariant guard: a stationary animal's heading cannot rotate,
    // except a slow deliberate turn (stepping). Enforced, not hoped for.
    if (true) {
      const moved = Math.hypot(m.pos.x - prevX, m.pos.z - prevZ) / Math.max(dt, 1e-4);
      const dh = wrapAngle(m.heading - prevHeading);
      if (moved < 0.12 && !m.turning) m.heading = prevHeading;
      else {
        const cap = (m.turning ? 0.13 : turnRateFor(sp, m.age, mode === "flee")) * dt;
        if (Math.abs(dh) > cap) m.heading = prevHeading + Math.sign(dh) * cap;
      }
    }
    m.state = b.state; m.headTarget = b.head; m.lookYaw = b.lookYaw; m.flick = b.flick;
  });
  return mode;
}
