// Procedural heightfield world. Analytic height function shared by rendering,
// player collision, and (later) creature placement. Deterministic, seeded.
export function hash2(x, z, seed = 1337) {
  let h = Math.sin(x * 127.1 + z * 311.7 + seed * 0.137) * 43758.5453;
  return h - Math.floor(h);
}
function smooth(t) { return t * t * (3 - 2 * t); }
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

export class Heightfield {
  constructor(world) {
    this.world = world;
    this.size = world.sizeMeters[0];
    this.waterLevel = world.waterLevel ?? 2.2;
    this.seed = world.seed ?? 1337;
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
    // River channel carve
    const dRiver = Math.abs(x - riverCenterX(z, this.world));
    const channel = Math.exp(-(dRiver * dRiver) / (2 * 55 * 55));
    h = h * (1 - channel * 0.92) + (this.waterLevel - 2.4) * channel * 0.92;
    // Oxbow pond near watering hole POI
    for (const poi of this.world.pointsOfInterest || []) {
      if (!poi.pondRadius) continue;
      const d = Math.hypot(x - poi.x, z - poi.z);
      const k = Math.exp(-(d * d) / (2 * poi.pondRadius * poi.pondRadius));
      h = h * (1 - k * 0.85) + (this.waterLevel - 1.6) * k * 0.85;
    }
    return h;
  }
  biomeAt(x, z, h = this.heightAt(x, z)) {
    const dRiver = Math.abs(x - riverCenterX(z, this.world));
    if (h < this.waterLevel + 0.4) return "river";
    if (h > 30) return "badlands";
    if (dRiver < 130) return "floodplain";
    if (x < -260) return "forest";
    if (x > 330) return "fern-prairie";
    return fbm(x * 0.002, z * 0.002, this.seed + 21) > 0.58 ? "forest" : "floodplain";
  }
}
