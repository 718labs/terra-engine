// Procedural heightfield world. Analytic height function shared by rendering,
// player collision, and (later) creature placement. Deterministic, seeded.
//
// World build-out (Dec 28 2026 playtest): the valley is a connected water
// network — main river + tributary creeks + lakes/ponds — and vegetation
// biomes cluster by noise fields (dense forest stands, open meadow,
// riparian corridors along water, sparse badlands) instead of uniform
// scatter. One cave is carved as a flattened floor disc under a rock mound
// built by the engine; the heightfield only flattens its floor/approach.
export function hash2(x, z, seed = 1337) {
  let h = Math.sin(x * 127.1 + z * 311.7 + seed * 0.137) * 43758.5453;
  return h - Math.floor(h);
}
function smooth(t) { return t * t * (3 - 2 * t); }
const clamp01 = t => Math.max(0, Math.min(1, t));
export function valueNoise(x, z, seed = 1337) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const a = hash2(xi, zi, seed), b = hash2(xi + 1, zi, seed);
  const c = hash2(xi, zi + 1, seed), d = hash2(xi + 1, zi + 1, seed);
  const u = smooth(xf), v = smooth(zf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; // 0..1
}
export function fbm(x, z, seed = 1337) {
  return valueNoise(x, z, seed) * 0.55 + valueNoise(x * 2.1, z * 2.1, seed + 7) * 0.3
       + valueNoise(x * 4.3, z * 4.3, seed + 13) * 0.15;
}

// River centerline: a meandering curve running north-south (along z).
export function riverCenterX(z, world) {
  return Math.sin(z * 0.0016 + 0.8) * 190 + Math.sin(z * 0.00045) * 120 + (world.riverOffsetX || 0);
}

// Distance from point to segment (for creek polylines).
export function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz || 1;
  const t = clamp01(((px - ax) * dx + (pz - az) * dz) / len2);
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

export class Heightfield {
  constructor(world) {
    this.world = world;
    this.size = world.sizeMeters[0];
    this.waterLevel = world.waterLevel ?? 2.2;
    this.seed = world.seed ?? 1337;
    // Precompute creek segments: [[x,z],...] polylines with a half-width.
    this.creeks = (world.creeks || []).map(c => ({
      width: c.width ?? 13,
      segments: c.points.slice(1).map((p, i) => [c.points[i][0], c.points[i][1], p[0], p[1]]),
    }));
    this.lakes = world.lakes || [];
  }

  creekDistAt(x, z) {
    let best = Infinity;
    for (const c of this.creeks)
      for (const [ax, az, bx, bz] of c.segments)
        best = Math.min(best, distToSegment(x, z, ax, az, bx, bz));
    return best;
  }
  // Signed distance to nearest lake shore (negative inside the lake).
  lakeShoreDistAt(x, z) {
    let best = Infinity;
    for (const l of this.lakes) best = Math.min(best, Math.hypot(x - l.x, z - l.z) - l.radius);
    return best;
  }
  // Distance to the nearest water body edge (river bank, creek, lake shore).
  waterDistAt(x, z) {
    const dRiver = Math.max(0, Math.abs(x - riverCenterX(z, this.world)) - 42);
    return Math.min(dRiver, this.creekDistAt(x, z), Math.max(0, this.lakeShoreDistAt(x, z)));
  }

  // Forest clustering field 0..1: large noise stands with clearings.
  // West bench is more wooded; a finer noise punches clearings/sightlines.
  forestDensityAt(x, z) {
    const s = this.seed;
    let d = 0.14 + fbm(x * 0.00115, z * 0.00115, s + 31);          // stands ~400 m
    d += Math.max(0, (-x - 150)) * 0.00035;                   // west bench wooded
    d -= Math.max(0, (x - 420)) * 0.00030;                    // east more open
    const clearing = fbm(x * 0.0045, z * 0.0045, s + 47);    // clearings ~110 m
    if (clearing > 0.66) d -= (clearing - 0.66) * 1.5;
    return clamp01(d);
  }

  heightAt(x, z) {
    const s = this.seed, half = this.size / 2;
    // Gentle floodplain relief
    let h = 6 + fbm(x * 0.0016, z * 0.0016, s) * 16 + fbm(x * 0.008, z * 0.008, s + 3) * 2.2;
    // Forest bench rising to the west, fern prairie east
    h += Math.max(0, (-x - 250)) * 0.012;
    // Badlands bluffs at the far edges (natural world boundary)
    const edge = Math.max(Math.abs(x), Math.abs(z)) / half;
    if (edge > 0.78) h += Math.pow((edge - 0.78) / 0.22, 2) * 55 * (0.7 + fbm(x * 0.004, z * 0.004, s + 9) * 0.6);
    // Main river channel carve
    const dRiver = Math.abs(x - riverCenterX(z, this.world));
    const channel = Math.exp(-(dRiver * dRiver) / (2 * 55 * 55));
    h = h * (1 - channel * 0.92) + (this.waterLevel - 2.4) * channel * 0.92;
    // Natural levees: raised sandy banks flanking the channel (Hell Creek
    // nesting/drinking habitat — dry ground right beside the water).
    const levee = Math.exp(-((dRiver - 78) ** 2) / (2 * 26 * 26));
    h += levee * 1.7 * (0.6 + fbm(z * 0.004, 3.7, s + 71) * 0.8);
    // Tributary creeks: narrower, mostly wading depth with deeper pools.
    for (const c of this.creeks) {
      let d = Infinity;
      for (const [ax, az, bx, bz] of c.segments) d = Math.min(d, distToSegment(x, z, ax, az, bx, bz));
      if (d > c.width * 3.2) continue;
      const k = Math.exp(-(d * d) / (2 * c.width * c.width));
      const pool = fbm(x * 0.01, z * 0.01, s + 61); // pools deepen here and there
      const bed = this.waterLevel - 0.55 - pool * 1.15;
      h = h * (1 - k * 0.97) + bed * k * 0.97;
    }
    // Lakes: broad bowls, swim-deep in the middle, gradual sandy shore.
    for (const l of this.lakes) {
      const d = Math.hypot(x - l.x, z - l.z);
      if (d > l.radius * 1.35) continue;
      const k = smooth(clamp01((1.28 - d / l.radius) / 0.78));
      const bed = this.waterLevel - (l.depth ?? 2.3);
      h = h * (1 - k * 0.97) + bed * k * 0.97;
    }
    // Oxbow ponds at POIs (watering hole, hot spring)
    for (const poi of this.world.pointsOfInterest || []) {
      if (!poi.pondRadius) continue;
      const d = Math.hypot(x - poi.x, z - poi.z);
      const k = Math.exp(-(d * d) / (2 * poi.pondRadius * poi.pondRadius));
      h = h * (1 - k * 0.85) + (this.waterLevel - 1.6) * k * 0.85;
    }
    // Cave floor disc + approach: flat ground under the engine's rock
    // mound so the player walks in on level ground (no heightfield void).
    const cave = this.world.cave;
    if (cave) {
      const d = Math.hypot(x - cave.x, z - cave.z);
      const r = cave.floorRadius ?? 58;
      if (d < r * 1.6) {
        const k = smooth(clamp01((r * 1.6 - d) / (r * 0.9)));
        h = h * (1 - k) + cave.floorY * k;
      }
    }
    return h;
  }

  biomeAt(x, z, h = this.heightAt(x, z)) {
    if (h < this.waterLevel + 0.4) return "river";
    const edge = Math.max(Math.abs(x), Math.abs(z)) / (this.size / 2);
    if (h > 30 || edge > 0.9) return "badlands";
    const wd = this.waterDistAt(x, z);
    // Swamp: poorly drained low ground beside water — taxodium, horsetails.
    if (h < this.waterLevel + 1.6 && wd < 72) return "swamp";
    // Riparian corridor / levee hugs every water body.
    if (wd < 30) return "riparian";
    const fd = this.forestDensityAt(x, z);
    if (fd > 0.55) return "forest";       // angiosperm canopy + conifers
    if (fd > 0.44) return "woodland";     // forest edge, scattered trees
    return "floodplain"; // open grazing floodplain — fern/shrub groundcover, NO grass (pre-grassland)
  }
}
