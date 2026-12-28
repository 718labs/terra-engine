// Terra Engine core: renderer, chunked terrain, sky/clock, vegetation,
// water, third-person player, touch + keyboard/mouse input. Phase 0.
import * as THREE from "three";
import { Clock, phaseForTime, formatTime, sunAngles } from "./clock.js";
import { Heightfield, hash2, fbm, riverCenterX } from "./terrain.js";
import { tankStep, angleLerp, waterMode, waterSpeedScale, slopeSpeedScale } from "./controls.js";

const BIOME_COLORS = {
  river: [0.45, 0.42, 0.30], floodplain: [0.30, 0.48, 0.20], forest: [0.20, 0.38, 0.20],
  "fern-prairie": [0.48, 0.58, 0.26], badlands: [0.62, 0.50, 0.38],
};
const lerp = (a, b, t) => a + (b - a) * t;
function mixColor(c1, c2, t) { return new THREE.Color(lerp(c1.r,c2.r,t), lerp(c1.g,c2.g,t), lerp(c1.b,c2.b,t)); }

// Sky/light keyframes by sun elevation: [elevation, skyTop, horizon, fog, sun, sunI, hemiI]
const SKY_KEYS = [
  [-0.35, 0x1a3050, 0x3a5480, 0x2a405c, 0xa9c6ff, 0.0, 0.88], // moonlit floor: never pitch black
  [-0.06, 0x2a3560, 0xe08a52, 0x9a7a68, 0xff9a55, 0.8, 0.55],
  [ 0.10, 0x4a7ec2, 0xf2c184, 0xc9b294, 0xffc27d, 1.7, 0.62],
  [ 0.45, 0x3f83d6, 0xbfe0f2, 0xc4dcee, 0xfff2dd, 2.6, 0.85],
  [ 1.00, 0x2f74d8, 0xcfeaf7, 0xd2e8f4, 0xffffff, 2.9, 0.95],
].map(([e, top, hor, fog, sun, si, hi]) => ({ e, top: new THREE.Color(top), hor: new THREE.Color(hor),
  fog: new THREE.Color(fog), sun: new THREE.Color(sun), si, hi }));
function skyAt(elev) {
  let a = SKY_KEYS[0], b = SKY_KEYS[SKY_KEYS.length - 1];
  for (let i = 0; i < SKY_KEYS.length - 1; i++)
    if (elev >= SKY_KEYS[i].e && elev <= SKY_KEYS[i + 1].e) { a = SKY_KEYS[i]; b = SKY_KEYS[i + 1]; break; }
  const t = THREE.MathUtils.clamp((elev - a.e) / Math.max(0.0001, b.e - a.e), 0, 1);
  return { top: mixColor(a.top, b.top, t), hor: mixColor(a.hor, b.hor, t), fog: mixColor(a.fog, b.fog, t),
           sun: mixColor(a.sun, b.sun, t), si: lerp(a.si, b.si, t), hi: lerp(a.hi, b.hi, t) };
}

export class Engine {
  constructor({ canvas, world, hud = null, saveSystem = null, params = {} }) {
    this.world = world; this.hud = hud; this.saveSystem = saveSystem;
    this.plugins = {}; this.verbs = []; this.events = {};
    this.heightfield = new Heightfield(world);
    const speed = parseFloat(params.speed || "1") || 1;
    this.clock = new Clock({ dayLengthMinutes: world.dayLengthMinutes ?? 20,
      startTime: params.time != null ? parseFloat(params.time) : (world.startTime ?? 0.32), speed });

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xc4dcee, 180, 1150);
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.1, 4000);

    this.sun = new THREE.DirectionalLight(0xffffff, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 1, far: 600 });
    this.sun.shadow.bias = -0.0006;
    this.scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xbfe0f2, 0x4a5a38, 0.85);
    this.scene.add(this.hemi);
    this.moon = new THREE.DirectionalLight(0x8fb4ff, 0);
    this.scene.add(this.moon);

    this._buildSky(); this._buildTerrain(); this._buildWater(); this._buildVegetation(); this._buildPlayer();
    this._input(canvas);
    this.resize(); addEventListener("resize", () => this.resize());

    // Restore save (position/time) unless ?reset or explicit ?time=
    this.spawn = world.spawn || { x: 0, z: 300, heading: 0 };
    this.player.pos.set(this.spawn.x, 0, this.spawn.z);
    this.player.heading = THREE.MathUtils.degToRad(this.spawn.heading || 0);
    this.camYaw = this.player.heading + Math.PI; this.camPitch = 0.30; this.pitchOffset = 0; this.lookTimer = 0; this.camDist = 10;
    if (params.reset && saveSystem) saveSystem.clear();
    const saved = (!params.reset && params.time == null && saveSystem) ? saveSystem.load() : null;
    if (saved?.core) {
      const c = saved.core;
      if (c.pos) this.player.pos.set(c.pos.x, 0, c.pos.z);
      if (c.heading != null) { this.player.heading = c.heading; this.camYaw = c.heading + Math.PI; }
      this.clock.restore(c.clock);
    }
    this._snapPlayerToGround();
    { // snap camera behind player on first frame (no long lerp from origin)
      const d = this.camDist || 11;
      this.camera.position.set(
        this.player.pos.x + Math.sin(this.camYaw) * Math.cos(this.camPitch) * d,
        this.player.pos.y + 2.2 + Math.sin(this.camPitch) * d,
        this.player.pos.z + Math.cos(this.camYaw) * Math.cos(this.camPitch) * d);
      this.camera.lookAt(this.player.pos.x, this.player.pos.y + 2, this.player.pos.z);
    }
    this._saveTimer = 0;
    addEventListener("pagehide", () => this.save());
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.save(); });
    this.clock.onPhaseChange(p => this.emit("onPhaseChange", p));
  }

  use(plugin) { plugin.register(this); return this; }
  on(name, fn) { (this.events[name] ||= []).push(fn); }
  emit(name, ...args) { (this.events[name] || []).forEach(f => f(...args)); }

  save() {
    if (!this.saveSystem) return;
    const ok = this.saveSystem.save({ core: {
      pos: { x: +this.player.pos.x.toFixed(1), z: +this.player.pos.z.toFixed(1) },
      heading: +this.player.heading.toFixed(3), clock: this.clock.serialize(),
    }, plugins: {} });
    if (ok && this.hud) this.hud.flashSaved();
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  _buildSky() {
    const geo = new THREE.SphereGeometry(2600, 24, 14);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(0x3f83d6) }, hor: { value: new THREE.Color(0xbfe0f2) } },
      vertexShader: "varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: `varying vec3 vP; uniform vec3 top; uniform vec3 hor;
        void main(){ float t=pow(clamp(normalize(vP).y,0.0,1.0),0.55);
        gl_FragColor=vec4(mix(hor,top,t),1.0); }`,
    });
    this.sky = new THREE.Mesh(geo, this.skyMat); this.scene.add(this.sky);
    // Stars
    const n = 900, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const th = hash2(i, 1) * Math.PI * 2, ph = Math.acos(hash2(i, 2) * 0.95);
      pos.set([Math.sin(ph) * Math.cos(th) * 2400, Math.cos(ph) * 2400 + 60, Math.sin(ph) * Math.sin(th) * 2400], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.starMat = new THREE.PointsMaterial({ color: 0xdfeaff, size: 3.9, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
    this.scene.add(new THREE.Points(sg, this.starMat));
    this.sunBall = new THREE.Mesh(new THREE.SphereGeometry(46, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xffe9b0, fog: false }));
    this.moonBall = new THREE.Mesh(new THREE.SphereGeometry(30, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xe8eef7, fog: false }));
    this.scene.add(this.sunBall, this.moonBall);
  }

  _buildTerrain() {
    const size = this.heightfield.size, chunks = 8, chunk = size / chunks, seg = 26;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true });
    const group = new THREE.Group();
    for (let cx = 0; cx < chunks; cx++) for (let cz = 0; cz < chunks; cz++) {
      const geo = new THREE.PlaneGeometry(chunk, chunk, seg, seg);
      geo.rotateX(-Math.PI / 2);
      const ox = -size / 2 + chunk * (cx + 0.5), oz = -size / 2 + chunk * (cz + 0.5);
      const p = geo.attributes.position, colors = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i) + ox, z = p.getZ(i) + oz;
        const h = this.heightfield.heightAt(x, z);
        p.setY(i, h);
        const biome = this.heightfield.biomeAt(x, z, h);
        let [r, g, b] = BIOME_COLORS[biome];
        const v = 0.88 + fbm(x * 0.02, z * 0.02, 55) * 0.28;
        if (h < this.heightfield.waterLevel + 0.9) { r = 0.52; g = 0.46; b = 0.33; } // muddy banks
        colors.set([r * v, g * v, b * v], i * 3);
      }
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(ox, 0, oz); mesh.receiveShadow = true;
      group.add(mesh);
    }
    this.scene.add(group);
  }

  _buildWater() {
    const size = this.heightfield.size;
    this.waterMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { t: { value: 0 }, color: { value: new THREE.Color(0x2e6f8e) }, opacity: { value: 0.78 } },
      vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: `varying vec2 vUv; uniform float t; uniform vec3 color; uniform float opacity;
        void main(){ float w=sin(vUv.x*900.0+t*1.4)*sin(vUv.y*760.0-t*1.1);
        float sparkle=smoothstep(0.86,1.0,w)*0.35;
        gl_FragColor=vec4(color+sparkle,opacity); }`,
    });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(size, size), this.waterMat);
    water.rotation.x = -Math.PI / 2; water.position.y = this.heightfield.waterLevel;
    this.scene.add(water);
  }

  _buildVegetation() {
    const hf = this.heightfield, dummy = new THREE.Object3D(), col = new THREE.Color();
    const place = (count, accept) => {
      const out = []; let guard = count * 30;
      while (out.length < count && guard-- > 0) {
        const x = (hash2(guard, 11) - 0.5) * hf.size * 0.94;
        const z = (hash2(guard, 23) - 0.5) * hf.size * 0.94;
        const h = hf.heightAt(x, z), biome = hf.biomeAt(x, z, h);
        if (accept(biome, h, x, z)) out.push({ x, z, h, s: 0.6 + hash2(guard, 37) * 1.1, sy: 0.75 + hash2(guard, 43) * 0.9, r: hash2(guard, 41) * Math.PI * 2, tilt: (hash2(guard, 47) - 0.5) * 0.14 });
      }
      return out;
    };
    const inst = (geo, mat, spots, yFn, colorFn) => {
      const m = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
      spots.forEach((s, i) => {
        dummy.position.set(s.x, yFn(s), s.z); dummy.rotation.set(s.tilt || 0, s.r, (s.tilt || 0) * 0.7);
        dummy.scale.set(s.s, s.s * (s.sy || 1), s.s); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
        if (colorFn) m.setColorAt(i, colorFn(s, col));
      });
      m.castShadow = true; m.receiveShadow = true; m.instanceMatrix.needsUpdate = true;
      this.scene.add(m); return m;
    };
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1, flatShading: true });
    const leafMat = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true });
    // Broadleaf (magnolia-analog) trees: forest + floodplain edges
    const broad = place(420, (b, h) => (b === "forest" || b === "floodplain") && h > hf.waterLevel + 1);
    inst(new THREE.CylinderGeometry(0.28, 0.5, 4.6, 6), trunkMat, broad, s => s.h + 2.3 * s.s);
    inst(new THREE.IcosahedronGeometry(2.9, 0), leafMat, broad, s => s.h + 6.4 * s.s,
      (s, c) => c.setHSL(0.23 + hash2(s.x, s.z) * 0.13, 0.42 + hash2(s.z, s.x) * 0.25, 0.20 + hash2(s.z, s.x) * 0.20));
    // Conifers: forest bench + badlands edge
    const con = place(340, (b, h) => (b === "forest" || b === "badlands") && h > hf.waterLevel + 1);
    inst(new THREE.CylinderGeometry(0.22, 0.4, 3.4, 6), trunkMat, con, s => s.h + 1.7 * s.s);
    inst(new THREE.ConeGeometry(2.0, 7.5, 7), leafMat, con, s => s.h + 6.6 * s.s,
      (s, c) => c.setHSL(0.32 + hash2(s.x, s.z) * 0.09, 0.38 + hash2(s.z, s.x) * 0.22, 0.16 + hash2(s.x, s.z) * 0.16));
    // Ferns / cycads: everywhere green
    const ferns = place(2600, (b, h) => b !== "badlands" && b !== "river" && h > hf.waterLevel + 0.5);
    const fernGeo = new THREE.ConeGeometry(1.55, 0.55, 9); fernGeo.scale(1, 1, 0.72);
    inst(fernGeo, leafMat, ferns, s => s.h + 0.30 * s.s,
      (s, c) => c.setHSL(0.27 + hash2(s.x, s.z) * 0.10, 0.55, 0.30 + hash2(s.z, s.x) * 0.18));
    const fernTop = new THREE.ConeGeometry(0.95, 0.7, 8);
    inst(fernTop, leafMat, ferns, s => s.h + 0.62 * s.s,
      (s, c) => c.setHSL(0.30 + hash2(s.z, s.x) * 0.08, 0.6, 0.36 + hash2(s.x, s.z) * 0.14));
    // Cycads: short trunk + umbrella frond crown (palm-like)
    const cycads = place(260, (b, h) => (b === "fern-prairie" || b === "floodplain") && h > hf.waterLevel + 0.8);
    inst(new THREE.CylinderGeometry(0.22, 0.34, 1.6, 7), trunkMat, cycads, s => s.h + 0.8 * s.s);
    inst(new THREE.CylinderGeometry(0.18, 2.15, 0.75, 9), leafMat, cycads, s => s.h + 1.85 * s.s,
      (s, c) => c.setHSL(0.34 + hash2(s.x, s.z) * 0.05, 0.5, 0.26 + hash2(s.z, s.x) * 0.12));
    // Bushes: squashed blobs
    const bushes = place(520, (b, h) => b !== "river" && h > hf.waterLevel + 0.6);
    const bushGeo = new THREE.IcosahedronGeometry(1.05, 0); bushGeo.scale(1.25, 0.62, 1);
    inst(bushGeo, leafMat, bushes, s => s.h + 0.55 * s.s,
      (s, c) => c.setHSL(0.24 + hash2(s.x, s.z) * 0.14, 0.45, 0.22 + hash2(s.z, s.x) * 0.16));
    // Dead snags: bare tilted trunks, pale gray
    const snags = place(90, (b, h) => h > hf.waterLevel + 1);
    snags.forEach(s => { s.tilt = 0.12 + hash2(s.x, s.z) * 0.3; });
    inst(new THREE.CylinderGeometry(0.07, 0.30, 5.2, 6),
      new THREE.MeshStandardMaterial({ color: 0x9a938a, roughness: 1, flatShading: true }),
      snags, s => s.h + 2.4 * s.s);
    // Reeds along banks
    const reeds = place(700, (b, h) => h > hf.waterLevel - 0.4 && h < hf.waterLevel + 1.4);
    inst(new THREE.CylinderGeometry(0.05, 0.09, 2.4, 5),
      new THREE.MeshStandardMaterial({ color: 0x7a8f4a, roughness: 1 }), reeds, s => s.h + 1.1 * s.s);
    // Rocks, denser in badlands
    const rocks = place(420, (b, h) => h > hf.waterLevel + 0.3);
    inst(new THREE.DodecahedronGeometry(1.1, 0),
      new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }),
      rocks, s => s.h + 0.3 * s.s,
      (s, c) => c.setHSL(0.07 + hash2(s.x, s.z) * 0.05, 0.12 + hash2(s.z, s.x) * 0.18, 0.34 + hash2(s.x, s.z) * 0.24));
    this.vegCounts = { broadleaf: broad.length, conifer: con.length, ferns: ferns.length, cycads: cycads.length, bushes: bushes.length, snags: snags.length, reeds: reeds.length, rocks: rocks.length };
    // Collision (Dec 28 playtest): spatial hash, circle colliders for
    // trunks/boulders with slide-around; ferns/bushes soft pass-through.
    this.colliders = [];
    const addCol = (spots, r) => spots.forEach(s => this.colliders.push({ x: s.x, z: s.z, r: r * s.s }));
    addCol(broad, 0.62); addCol(con, 0.55); addCol(cycads, 0.48); addCol(snags, 0.42); addCol(rocks, 1.05);
    this.softSpots = [];
    ferns.forEach(s => this.softSpots.push({ x: s.x, z: s.z, r: 1.3 * s.s }));
    bushes.forEach(s => this.softSpots.push({ x: s.x, z: s.z, r: 1.1 * s.s }));
    const CELL = 8; this._cell = CELL;
    const hash = list => { const m = new Map();
      for (const c of list) { const key = Math.floor(c.x / CELL) + "," + Math.floor(c.z / CELL);
        if (!m.has(key)) m.set(key, []); m.get(key).push(c); } return m; };
    this._colHash = hash(this.colliders); this._softHash = hash(this.softSpots);
  }

  _buildPlayer() {
    // Low-poly field naturalist (Dec 28 playtest: no more stick figure).
    // Procedural hierarchy with real joints: shoulder->elbow->hand,
    // hip->knee->boot, waist->chest->neck->head. Front is local -Z,
    // backpack on +Z. ~1.85 m tall. Shared materials keep draw calls low.
    const g = new THREE.Group();
    const M = (c, r=0.9) => new THREE.MeshStandardMaterial({ color: c, roughness: r, flatShading: true });
    const shirt = M(0x7d8b5a), shirtDk = M(0x64714a), trousers = M(0x5d5244),
      skin = M(0xb07a52, 0.75), hair = M(0x2e241c), leather = M(0x6b4a2f),
      packMat = M(0x8a5a34), packDk = M(0x6e4525), hatMat = M(0xa8895c), bootMat = M(0x4a3524);
    const add = (parent, geo, mat, x, y, z, sx=1, sy=1, sz=1) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z);
      m.scale.set(sx, sy, sz); m.castShadow = true; parent.add(m); return m;
    };
    const limb = (parent, x, y, z) => { const j = new THREE.Group(); j.position.set(x, y, z); parent.add(j); return j; };
    const seg = (joint, rTop, rBot, len, mat, flat=0.82) =>
      add(joint, new THREE.CylinderGeometry(rTop, rBot, len, 8), mat, 0, -len/2, 0, 1, 1, flat);

    // Hips + belt
    const hips = limb(g, 0, 0.98, 0);
    add(hips, new THREE.CylinderGeometry(0.205, 0.19, 0.24, 10), trousers, 0, -0.05, 0, 1.12, 1, 0.78);
    add(hips, new THREE.CylinderGeometry(0.215, 0.215, 0.07, 10), leather, 0, 0.075, 0, 1.12, 1, 0.78);
    add(hips, new THREE.BoxGeometry(0.09, 0.055, 0.03), M(0xc9a44e, 0.45), 0, 0.075, -0.175);

    // Torso: tapered chest, shirt, collar, pockets, backpack + straps
    const torso = limb(hips, 0, 0.10, 0);
    add(torso, new THREE.CylinderGeometry(0.235, 0.185, 0.52, 10), shirt, 0, 0.26, 0, 1.18, 1, 0.74);
    add(torso, new THREE.CylinderGeometry(0.20, 0.235, 0.16, 10), shirtDk, 0, 0.06, 0, 1.15, 1, 0.74);
    add(torso, new THREE.BoxGeometry(0.11, 0.12, 0.025), shirtDk, -0.115, 0.34, -0.165);
    add(torso, new THREE.BoxGeometry(0.11, 0.12, 0.025), shirtDk,  0.115, 0.34, -0.165);
    const pack = add(torso, new THREE.BoxGeometry(0.40, 0.52, 0.22), packMat, 0, 0.27, 0.255);
    add(torso, new THREE.BoxGeometry(0.42, 0.13, 0.24), packDk, 0, 0.53, 0.255);       // lid
    add(torso, new THREE.BoxGeometry(0.28, 0.22, 0.05), packDk, 0, 0.18, 0.385);       // rear pocket
    add(torso, new THREE.CylinderGeometry(0.055, 0.055, 0.34, 8), M(0x9c4a38), 0, 0.63, 0.255, 1, 1, 1).rotation.z = Math.PI/2; // bedroll
    for (const sx of [-1, 1]) {
      const strap = add(torso, new THREE.BoxGeometry(0.07, 0.46, 0.03), leather, sx*0.145, 0.30, -0.175);
      strap.rotation.x = 0.06;
    }

    // Neck + head + hat + face hint (nose, eyes, hair at back)
    const neck = limb(torso, 0, 0.52, 0);
    add(neck, new THREE.CylinderGeometry(0.065, 0.075, 0.13, 8), skin, 0, 0.04, 0);
    const head = limb(neck, 0, 0.10, 0);
    add(head, new THREE.SphereGeometry(0.145, 12, 10), skin, 0, 0.10, 0, 0.92, 1.08, 0.98);
    add(head, new THREE.SphereGeometry(0.148, 12, 8), hair, 0, 0.13, 0.035, 0.94, 0.92, 0.98); // hair cap/back
    add(head, new THREE.ConeGeometry(0.028, 0.07, 6), skin, 0, 0.075, -0.15).rotation.x = -Math.PI/2.3; // nose
    for (const sx of [-1, 1]) add(head, new THREE.SphereGeometry(0.016, 6, 6), hair, sx*0.052, 0.115, -0.132);
    add(head, new THREE.CylinderGeometry(0.235, 0.255, 0.035, 14), hatMat, 0, 0.205, 0); // brim
    add(head, new THREE.CylinderGeometry(0.135, 0.155, 0.14, 12), hatMat, 0, 0.285, 0);  // crown
    add(head, new THREE.CylinderGeometry(0.158, 0.16, 0.045, 12), leather, 0, 0.23, 0);  // hat band

    // Arms: shoulder ball, upper arm (rolled sleeve), elbow, forearm, hand
    const mkArm = side => {
      const sh = limb(torso, side*0.30, 0.46, 0);
      add(sh, new THREE.SphereGeometry(0.105, 10, 8), shirt, side*0.015, 0, 0, 1, 1.05, 1);
      seg(sh, 0.082, 0.068, 0.30, shirt);
      add(sh, new THREE.CylinderGeometry(0.075, 0.078, 0.07, 8), shirtDk, 0, -0.30, 0, 1, 1, 0.85); // cuff
      const el = limb(sh, 0, -0.32, 0);
      seg(el, 0.058, 0.046, 0.27, skin);
      add(el, new THREE.BoxGeometry(0.075, 0.13, 0.04), skin, 0, -0.325, -0.008); // hand
      sh.rotation.z = side * 0.10; // arms hang slightly away from body
      return { sh, el };
    };
    // Legs: thigh, knee, shin (trouser), boot with toe forward (-Z)
    const mkLeg = side => {
      const hip = limb(hips, side*0.125, -0.10, 0);
      seg(hip, 0.105, 0.082, 0.42, trousers, 0.9);
      const knee = limb(hip, 0, -0.44, 0);
      seg(knee, 0.075, 0.058, 0.38, trousers, 0.88);
      add(knee, new THREE.CylinderGeometry(0.068, 0.072, 0.10, 8), bootMat, 0, -0.40, 0); // boot shaft
      add(knee, new THREE.BoxGeometry(0.105, 0.07, 0.27), bootMat, 0, -0.455, -0.055);    // boot/foot
      return { hip, knee };
    };
    const aL = mkArm(-1), aR = mkArm(1), lL = mkLeg(-1), lR = mkLeg(1);
    this.parts = { hips, torso, neck, head, pack,
      armL: aL.sh, armR: aR.sh, elbowL: aL.el, elbowR: aR.el,
      legL: lL.hip, legR: lR.hip, kneeL: lL.knee, kneeR: lR.knee };

    // Soft contact shadow blob (grounds the character even where the
    // directional shadow is soft/absent at night).
    const cv = document.createElement("canvas"); cv.width = cv.height = 128;
    const ctx = cv.getContext("2d");
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, "rgba(0,0,0,0.55)"); grad.addColorStop(0.65, "rgba(0,0,0,0.28)"); grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grad; ctx.fillRect(0, 0, 128, 128);
    const blob = new THREE.Mesh(new THREE.CircleGeometry(0.62, 24),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }));
    blob.rotation.x = -Math.PI/2; blob.renderOrder = 2;
    this.scene.add(blob); this._blob = blob;

    g.rotation.order = "YXZ"; // yaw (heading) then local pitch (swim lean)
    this.scene.add(g);
    this.player = { group: g, pos: new THREE.Vector3(), heading: 0, speed: 0, walkCycle: 0, crouch: false, crouchAmt: 0, water: "dry", waterDepth: 0, idleT: 0 };
  }

  _input(canvas) {
    this.keys = new Set(); this.joy = { x: 0, y: 0, active: false, id: null };
    this.look = { id: null, lx: 0, ly: 0 };
    addEventListener("keydown", e => {
      if (e.code.startsWith("Arrow") || e.code.startsWith("Page")) e.preventDefault();
      if (e.code === "KeyV" || e.code === "Home") this.resetLook();
      this.keys.add(e.code); if (e.code === "KeyC") this.player.crouch = !this.player.crouch;
    });
    addEventListener("keyup", e => this.keys.delete(e.code));
    canvas.style.touchAction = "none";
    const stick = this.hud?.stick;
    canvas.addEventListener("pointerdown", e => {
      canvas.setPointerCapture(e.pointerId);
      if (e.pointerType === "touch" && e.clientX < innerWidth * 0.45 && !this.joy.active) {
        this.joy.active = true; this.joy.id = e.pointerId; this.joy.ox = e.clientX; this.joy.oy = e.clientY;
        if (stick) { stick.hidden = false; stick.style.left = (e.clientX - 55) + "px"; stick.style.top = (e.clientY - 55) + "px"; }
      } else {
        const now = performance.now();
        if (now - (this.look.lastTap || 0) < 350) this.resetLook();
        this.look.lastTap = now;
        this.look.id = e.pointerId; this.look.lx = e.clientX; this.look.ly = e.clientY;
      }
    });
    canvas.addEventListener("pointermove", e => {
      if (this.joy.active && e.pointerId === this.joy.id) {
        let dx = (e.clientX - this.joy.ox) / 48, dy = (e.clientY - this.joy.oy) / 48;
        const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
        this.joy.x = dx; this.joy.y = dy;
        const knob = stick?.querySelector(".terra-stick-knob");
        if (knob) knob.style.transform = `translate(${dx * 34}px, ${dy * 34}px)`;
      } else if (e.pointerId === this.look.id) {
        this.camYaw -= (e.clientX - this.look.lx) * 0.0052; this.lookTimer = 3.5; // free-look hold
        this.pitchOffset = THREE.MathUtils.clamp((this.pitchOffset || 0) + (e.clientY - this.look.ly) * 0.004, -0.55, 0.85); // manual look up/down, eases back
        this.look.lx = e.clientX; this.look.ly = e.clientY;
      }
    });
    const end = e => {
      if (e.pointerId === this.joy.id) { this.joy.active = false; this.joy.x = this.joy.y = 0; if (stick) stick.hidden = true; }
      if (e.pointerId === this.look.id) this.look.id = null;
    };
    canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end);
    canvas.addEventListener("wheel", e => {
      this.camDist = THREE.MathUtils.clamp((this.camDist || 11) + Math.sign(e.deltaY) * 1.6, 5, 26);
    }, { passive: true });
    this.camDist = 11;
  }

  _nearby(hash, x, z) {
    const out = [], cx = Math.floor(x / this._cell), cz = Math.floor(z / this._cell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const list = hash.get((cx + i) + "," + (cz + j)); if (list) out.push(...list);
    }
    return out;
  }
  _collide() {
    const p = this.player, pr = 0.45;
    p.colliding = false;
    for (const c of this._nearby(this._colHash, p.pos.x, p.pos.z)) {
      const dx = p.pos.x - c.x, dz = p.pos.z - c.z, rr = c.r + pr;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr && d2 > 0.0001) {
        const d = Math.sqrt(d2);
        p.pos.x = c.x + dx / d * rr; p.pos.z = c.z + dz / d * rr; // slide around
        p.colliding = true;
      }
    }
    p.softSlow = this._nearby(this._softHash, p.pos.x, p.pos.z)
      .some(c => Math.hypot(p.pos.x - c.x, p.pos.z - c.z) < c.r);
  }

  resetLook() { this.lookTimer = 0; this.pitchOffset = 0; this._resettingLook = true; }

  _snapPlayerToGround() {
    // No walking on water (Dec 28 playtest): feet follow terrain under
    // water (wade, water rises knees->waist); deeper than waist = swim,
    // body prone at surface with head above.
    const p = this.player;
    const h = this.heightfield.heightAt(p.pos.x, p.pos.z);
    p.waterDepth = Math.max(0, this.heightfield.waterLevel - h);
    p.water = waterMode(p.waterDepth);
    p.pos.y = p.water === "swim" ? this.heightfield.waterLevel - 0.38 : h;
    p.group.position.copy(p.pos);
    p.group.rotation.x = p.water === "swim" ? 1.05 : 0; // head toward movement
  }

  _updatePlayer(dt) {
    // Third-person tank controls (Akito playtest, Dec 28 2026): character
    // always faces away from camera; Left/Right (A/D, joystick x) TURN the
    // character and the camera follows behind; W/Up (joystick up) moves
    // forward in facing direction; S/Down steps back, still facing forward.
    const p = this.player, k = this.keys;
    let turn = this.joy.x;            // joystick right = turn right
    let fwd = -this.joy.y;            // joystick up = forward
    if (k.has("KeyW") || k.has("ArrowUp")) fwd += 1;
    if (k.has("KeyS") || k.has("ArrowDown")) fwd -= 1;
    if (k.has("KeyA") || k.has("ArrowLeft")) turn -= 1;
    if (k.has("KeyD") || k.has("ArrowRight")) turn += 1;
    turn = THREE.MathUtils.clamp(turn, -1, 1);
    fwd = THREE.MathUtils.clamp(fwd, -1, 1);
    const run = k.has("ShiftLeft") || k.has("ShiftRight") || fwd > 0.92;
    const baseSpeed = p.crouch && p.water !== "swim" ? 2.0 : run ? 8.5 : 4.6;
    const maxSpeed = baseSpeed * waterSpeedScale(p.waterDepth || 0) * (p.softSlow ? 0.72 : 1); // ferns/bushes rustle-slow
    if (Math.abs(turn) > 0.04) p.heading = tankStep(p.heading, turn, dt, p.crouch ? 1.4 : 1.9);
    // Slope ahead (signed by movement direction): climb slower, too steep
    // blocks. No treadmill: blocked/clamped movement zeroes speed + anim.
    const dir = fwd < 0 ? -1 : 1;
    const aheadX = p.pos.x + Math.sin(p.heading) * dir * 2.2;
    const aheadZ = p.pos.z + Math.cos(p.heading) * dir * 2.2;
    const grade = p.water === "swim" ? 0
      : (this.heightfield.heightAt(aheadX, aheadZ) - this.heightfield.heightAt(p.pos.x, p.pos.z)) / 2.2;
    p.grade = grade;
    const slopeScale = slopeSpeedScale(grade);
    const targetSpeed = (fwd >= 0 ? maxSpeed * fwd : maxSpeed * 0.55 * fwd) * slopeScale;
    p.speed = lerp(p.speed, targetSpeed, Math.min(1, dt * (Math.abs(fwd) > 0.04 ? 6 : 8)));
    if (Math.abs(p.speed) < 0.02 && Math.abs(fwd) <= 0.04) p.speed = 0;
    const prevX = p.pos.x, prevZ = p.pos.z;
    p.pos.x += Math.sin(p.heading) * p.speed * dt;
    p.pos.z += Math.cos(p.heading) * p.speed * dt;
    // Soft world boundary: badlands bluffs rise from edge>0.78 of half-size;
    // hard clamp 30 m inside the 2x2 km terrain edge so the player can
    // never walk off into void. Clamp = gentle stop, turn around to leave.
    const lim = this.heightfield.size / 2 - 30;
    p.pos.x = THREE.MathUtils.clamp(p.pos.x, -lim, lim);
    p.pos.z = THREE.MathUtils.clamp(p.pos.z, -lim, lim);
    this._collide();
    const moved = Math.hypot(p.pos.x - prevX, p.pos.z - prevZ);
    p.blocked = Math.abs(fwd) > 0.04 && moved < Math.abs(p.speed) * dt * 0.25;
    if (p.blocked) p.speed = lerp(p.speed, 0, Math.min(1, dt * 10));
    this._snapPlayerToGround();
    p.group.rotation.y = p.heading;
    if (p.water !== "swim") p.group.rotation.x = THREE.MathUtils.clamp(Math.atan(grade) * 0.55, -0.35, 0.45); // lean into hill
    // Procedural animation: jointed walk/run, crouch pose, swim crawl,
    // idle breathing. Knees bend on the swing-through, elbows pump.
    const moving = Math.abs(p.speed) > 0.15 && !p.blocked;
    p.walkCycle += dt * (2.2 + Math.abs(p.speed) * 1.35) * (moving ? 1 : 0) * Math.sign(p.speed || 1);
    p.idleT += dt;
    const P = this.parts, amp = Math.min(0.68, Math.abs(p.speed) * 0.115);
    const sw = Math.sin(p.walkCycle) * amp, sw2 = Math.sin(p.walkCycle + Math.PI) * amp;
    const crouchTarget = p.crouch && p.water !== "swim" ? 1 : 0;
    p.crouchAmt = lerp(p.crouchAmt || 0, crouchTarget, Math.min(1, dt * 7));
    const cr = p.crouchAmt, breathe = Math.sin(p.idleT * 1.6) * (moving ? 0.25 : 1);
    if (p.water === "swim") {
      // Front crawl: arms windmill alternately, legs flutter, head up.
      const c = p.walkCycle * 0.9;
      P.armL.rotation.x = Math.sin(c) * 2.4 - 0.6; P.armR.rotation.x = Math.sin(c + Math.PI) * 2.4 - 0.6;
      P.elbowL.rotation.x = -0.5 - Math.max(0, Math.cos(c)) * 0.7;
      P.elbowR.rotation.x = -0.5 - Math.max(0, -Math.cos(c)) * 0.7;
      P.legL.rotation.x = Math.sin(c * 2) * 0.35; P.legR.rotation.x = -Math.sin(c * 2) * 0.35;
      P.kneeL.rotation.x = 0.25 + Math.max(0, Math.sin(c * 2)) * 0.3;
      P.kneeR.rotation.x = 0.25 + Math.max(0, -Math.sin(c * 2)) * 0.3;
      P.torso.rotation.x = 0; P.hips.position.y = 0.98; P.head.rotation.x = -0.55;
    } else {
      P.legL.rotation.x = sw - cr * 0.85; P.legR.rotation.x = sw2 - cr * 0.55;
      // Knee bends most while that leg swings forward through the air.
      P.kneeL.rotation.x = Math.max(0.04, -Math.sin(p.walkCycle - 0.7)) * amp * 1.15 + cr * 1.25;
      P.kneeR.rotation.x = Math.max(0.04, Math.sin(p.walkCycle - 0.7)) * amp * 1.15 + cr * 0.95;
      const armAmp = amp * (p.water === "wade" ? 0.45 : 0.85);
      P.armL.rotation.x = -sw * 0.9 - cr * 0.35 + breathe * 0.015;
      P.armR.rotation.x = -sw2 * 0.9 - cr * 0.35 - breathe * 0.015;
      P.armL.rotation.z = -0.10 - (p.water === "wade" ? 0.35 : 0) - cr * 0.12;
      P.armR.rotation.z =  0.10 + (p.water === "wade" ? 0.35 : 0) + cr * 0.12;
      P.elbowL.rotation.x = -0.28 - Math.max(0, sw) * 0.55 - cr * 0.4;
      P.elbowR.rotation.x = -0.28 - Math.max(0, sw2) * 0.55 - cr * 0.4;
      P.torso.rotation.x = cr * 0.42 + Math.min(0.14, Math.abs(p.speed) * 0.016) + breathe * 0.012;
      P.torso.rotation.y = Math.sin(p.walkCycle) * amp * 0.14;      // counter-rotation
      P.hips.rotation.y = -Math.sin(p.walkCycle) * amp * 0.10;
      P.hips.position.y = 0.98 - cr * 0.34;
      P.head.rotation.x = -cr * 0.25 + breathe * 0.01;
    }
    // Head turns toward free-look direction (person looking around).
    let lookDiff = ((this.camYaw - p.heading - Math.PI + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    P.head.rotation.y = lerp(P.head.rotation.y, THREE.MathUtils.clamp(-lookDiff, -0.85, 0.85), Math.min(1, dt * 6));
    P.torso.scale.y = 1 + breathe * 0.008; // idle breathing
    p.group.position.y += p.water === "swim"
      ? Math.sin(p.walkCycle * 0.7) * 0.06
      : Math.abs(Math.sin(p.walkCycle)) * 0.06 * Math.min(1, Math.abs(p.speed) / 4) * (1 - cr * 0.6);
    p.group.scale.y = 1;
    // Contact shadow follows on terrain (or water surface when swimming).
    if (this._blob) {
      const gy = p.water === "swim" ? this.heightfield.waterLevel + 0.02
        : this.heightfield.heightAt(p.pos.x, p.pos.z) + 0.03;
      this._blob.position.set(p.pos.x, gy, p.pos.z);
      const bs = p.water === "swim" ? 1.5 : 1;
      this._blob.scale.set(bs, bs * 1.25, 1);
    }
    // Free-look (head turn): drag / Q,E (or , .) look left/right,
    // R,F (or PgUp/PgDn) look up/down — independent of movement facing.
    // Holds ~3.5s after last look input, then eases back behind character.
    // V / Home / double-tap resets immediately.
    let lookTurn = 0, lookPitch = 0;
    if (k.has("KeyQ") || k.has("Comma")) lookTurn += 1;   // look left
    if (k.has("KeyE") || k.has("Period")) lookTurn -= 1;  // look right
    if (k.has("KeyR") || k.has("PageUp")) lookPitch -= 1; // look up
    if (k.has("KeyF") || k.has("PageDown")) lookPitch += 1; // look down
    if (lookTurn || lookPitch) {
      this.camYaw += lookTurn * 1.7 * dt;
      this.pitchOffset = THREE.MathUtils.clamp((this.pitchOffset || 0) + lookPitch * 1.1 * dt, -0.55, 0.85);
      this.lookTimer = 3.5; this._resettingLook = false;
    }
    if (this.lookTimer > 0) this.lookTimer -= dt;
    const active = Math.abs(turn) > 0.04 || Math.abs(fwd) > 0.04;
    if ((active || this._resettingLook) && this.look.id == null && this.lookTimer <= 0) {
      this.camYaw = angleLerp(this.camYaw, p.heading + Math.PI, dt * (this._resettingLook ? 7 : 2.2));
      if (Math.abs(((this.camYaw - p.heading - Math.PI + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < 0.02) this._resettingLook = false;
    }
    // Camera follow. Pitch follows terrain slope (look up uphill, down
    // downhill) smoothly; manual drag pitch eases back while moving.
    if ((active || this._resettingLook) && this.look.id == null && this.lookTimer <= 0) this.pitchOffset = lerp(this.pitchOffset || 0, 0, Math.min(1, dt * 1.2));
    const slopePitch = Math.atan(p.grade || 0) * 0.5;
    this._effPitch = lerp(this._effPitch ?? this.camPitch,
      THREE.MathUtils.clamp(this.camPitch + (this.pitchOffset || 0) - slopePitch, -0.25, 1.15),
      Math.min(1, dt * 3.5));
    const dist = this.camDist || 11, ep = this._effPitch;
    const cx = p.pos.x + Math.sin(this.camYaw) * Math.cos(ep) * dist;
    const cz = p.pos.z + Math.cos(this.camYaw) * Math.cos(ep) * dist;
    const cy = Math.max(p.pos.y + 2.2 + Math.sin(ep) * dist,
      this.heightfield.heightAt(cx, cz) + 1.2);
    this.camera.position.lerp(new THREE.Vector3(cx, cy, cz), Math.min(1, dt * 7));
    this.camera.lookAt(p.pos.x, p.pos.y + 2.0 + Math.tan(slopePitch) * dist * 0.55, p.pos.z);
    this.sky.position.copy(this.camera.position);
  }

  _updateSky() {
    const t = this.clock.time, { elevation, azimuth } = sunAngles(t);
    const sky = skyAt(elevation);
    this.skyMat.uniforms.top.value.copy(sky.top);
    this.skyMat.uniforms.hor.value.copy(sky.hor);
    this.scene.fog.color.copy(sky.fog);
    this.scene.fog.near = elevation < -0.05 ? 90 : 180;
    this.scene.fog.far = elevation < -0.05 ? 780 : 1150;
    const p = this.player.pos;
    const sunDir = new THREE.Vector3(Math.cos(azimuth) * 0.85, Math.max(elevation, -0.4), Math.sin(azimuth) * 0.55).normalize();
    this.sun.position.copy(p).addScaledVector(sunDir, 320);
    this.sun.target.position.copy(p);
    this.sun.color.copy(sky.sun); this.sun.intensity = sky.si;
    this.sun.castShadow = elevation > 0.02;
    this.hemi.color.copy(sky.hor); this.hemi.intensity = sky.hi;
    this.moon.intensity = elevation < -0.08 ? 1.4 : elevation < 0.05 ? 0.45 : 0; // blue-silver moonlight
    this.moon.position.set(p.x - sunDir.x * 300, p.y + 260, p.z - sunDir.z * 300);
    this.starMat.opacity = THREE.MathUtils.clamp((-elevation - 0.02) * 3.4, 0, 1);
    const c = this.camera.position;
    this.sunBall.position.copy(c).addScaledVector(sunDir, 2200);
    this.sunBall.visible = elevation > -0.12;
    this.sunBall.material.color.copy(sky.sun);
    this.moonBall.position.set(c.x - sunDir.x * 2200, c.y + Math.max(0.25, -elevation) * 1500, c.z - sunDir.z * 2200);
    this.moonBall.visible = elevation < 0.12;
    this.waterMat.uniforms.color.value.copy(sky.top).lerp(new THREE.Color(0x1d4e63), 0.55);
    if (this.hud) {
      this.hud.setClock(this.clock.phase, formatTime(t), this.clock.day);
      this.hud.setHeading(THREE.MathUtils.radToDeg(Math.atan2(Math.sin(this.player.heading), -Math.cos(this.player.heading))) + 180);
    }
  }

  start() {
    this._last = performance.now(); this._frames = 0; this._fpsT = 0; this.fps = 0;
    const loop = now => {
      requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - this._last) / 1000); this._last = now;
      this.clock.update(dt);
      this._updatePlayer(dt);
      this._updateSky();
      this.waterMat.uniforms.t.value += dt;
      this._saveTimer += dt;
      if (this._saveTimer > 8) { this._saveTimer = 0; this.save(); }
      this.renderer.render(this.scene, this.camera);
      this._frames++; this._fpsT += dt;
      if (this._fpsT >= 1) { this.fps = Math.round(this._frames / this._fpsT); this._frames = 0; this._fpsT = 0; }
    };
    requestAnimationFrame(loop);
    return this;
  }

  stats() {
    const info = this.renderer.info;
    return { drawCalls: info.render.calls, triangles: info.render.triangles, fps: this.fps,
      phase: this.clock.phase, time: formatTime(this.clock.time), day: this.clock.day,
      player: { x: +this.player.pos.x.toFixed(1), y: +this.player.pos.y.toFixed(1), z: +this.player.pos.z.toFixed(1),
        heading: +this.player.heading.toFixed(3), speed: +this.player.speed.toFixed(2),
        water: this.player.water, waterDepth: +(this.player.waterDepth || 0).toFixed(2), grade: +(this.player.grade || 0).toFixed(2), blocked: !!this.player.blocked },
      camYaw: +this.camYaw.toFixed(3),
      biome: this.heightfield.biomeAt(this.player.pos.x, this.player.pos.z), vegetation: this.vegCounts };
  }
}

export function createEngine(opts) { return new Engine(opts); }
export { Clock, phaseForTime, formatTime, Heightfield, riverCenterX };
