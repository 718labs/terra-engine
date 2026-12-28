// Pure control math (no Three.js) so it is headless-testable.
// Heading convention: forward = (sin h, cos h) in xz; camera sits at
// heading+PI (behind the character). Screen-right is (-cos h, sin h), so
// turning RIGHT decreases heading and turning LEFT increases it.
// (Dec 28 2026 playtest: old camera-relative strafe inverted left/right;
// controls are now third-person tank style — turn + forward/back.)
export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
export function angleLerp(a, b, t) { return a + wrapAngle(b - a) * Math.min(1, t); }
// turn: -1 (left) .. +1 (right). Returns new heading.
export function tankStep(heading, turn, dt, turnRate = 1.9) {
  return wrapAngle(heading - turn * turnRate * dt);
}
// Forward unit vector for a heading.
export function forwardVec(heading) { return { x: Math.sin(heading), z: Math.cos(heading) }; }
// Screen-right unit vector when camera is behind heading.
export function rightVec(heading) { return { x: -Math.cos(heading), z: Math.sin(heading) }; }

// Water: depth = waterLevel - terrainHeight at player.
// dry <=0.15, wade (slow, sinks to terrain) <=1.05, swim deeper.
export function waterMode(depth) {
  if (depth <= 0.15) return "dry";
  if (depth <= 1.05) return "wade";
  return "swim";
}
export function waterSpeedScale(depth) {
  const m = waterMode(depth);
  if (m === "dry") return 1;
  if (m === "swim") return 0.42;
  return Math.max(0.45, 1 - depth * 0.45);
}

// Slope: grade = rise/run ahead. Reasonable grades climb slower; very
// steep (>1.1, ~48deg) blocks (gentle stop, find a gentler route — bluff
// grades top out ~0.5-0.7, so tops stay reachable).
export function slopeSpeedScale(grade) {
  if (grade > 1.1) return 0;
  if (grade > 0) return Math.max(0.35, 1 / (1 + grade * 1.15));
  return Math.min(1.15, 1 - grade * 0.25); // downhill slightly faster
}
