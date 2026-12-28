// Terra Engine core: renderer, chunked terrain, sky/clock, vegetation,
// water, third-person player, touch + keyboard/mouse input. Phase 0.
import * as THREE from "three";
import { Clock, phaseForTime, formatTime, sunAngles } from "./clock.js";
import { Heightfield, hash2, fbm, riverCenterX } from "./terrain.js";

const BIOME_COLORS = {
  river: [0.45, 0.42, 0.30], floodplain: [0.30, 0.48, 0.20], forest: [0.20, 0.38, 0.20],
  "fern-prairie": [0.48, 0.58, 0.26], badlands: [0.62, 0.50, 0.38],
};
const lerp = (a, b, t) => a + (b - a) * t;
function mixColor(c1, c2, t) { return new THREE.Color(lerp(c1.r,c2.r,t), lerp(c1.g,c2.g,t), lerp(c1.b,c2.b,t)); }

// Sky/light keyframes by sun elevation: [elevation, skyTop, horizon, fog, sun, sunI, hemiI]
const SKY_KEYS = [
  [-0.35, 0x050914, 0x0d1626, 0x0a1220, 0x8fb4ff, 0.0, 0.22],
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
    this.camYaw = this.player.heading + Math.PI; this.camPitch = 0.30; this.camDist = 10;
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
    this.starMat = new THREE.PointsMaterial({ color: 0xdfeaff, size: 3.2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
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
        if (accept(biome, h, x, z)) out.push({ x, z, h, s: 0.75 + hash2(guard, 37) * 0.7, r: hash2(guard, 41) * Math.PI * 2 });
      }
      return out;
    };
    const inst = (geo, mat, spots, yFn, colorFn) => {
      const m = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
      spots.forEach((s, i) => {
        dummy.position.set(s.x, yFn(s), s.z); dummy.rotation.set(0, s.r, 0);
        dummy.scale.setScalar(s.s); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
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
      (s, c) => c.setHSL(0.29 + hash2(s.x, s.z) * 0.05, 0.5, 0.26 + hash2(s.z, s.x) * 0.12));
    // Conifers: forest bench + badlands edge
    const con = place(340, (b, h) => (b === "forest" || b === "badlands") && h > hf.waterLevel + 1);
    inst(new THREE.CylinderGeometry(0.22, 0.4, 3.4, 6), trunkMat, con, s => s.h + 1.7 * s.s);
    inst(new THREE.ConeGeometry(2.0, 7.5, 7), leafMat, con, s => s.h + 6.6 * s.s,
      (s, c) => c.setHSL(0.36, 0.45, 0.20 + hash2(s.x, s.z) * 0.1));
    // Ferns / cycads: everywhere green
    const ferns = place(2600, (b, h) => b !== "badlands" && b !== "river" && h > hf.waterLevel + 0.5);
    inst(new THREE.ConeGeometry(1.35, 1.1, 7), leafMat, ferns, s => s.h + 0.42 * s.s,
      (s, c) => c.setHSL(0.30 + hash2(s.x, s.z) * 0.06, 0.55, 0.30 + hash2(s.z, s.x) * 0.14));
    // Reeds along banks
    const reeds = place(700, (b, h) => h > hf.waterLevel - 0.4 && h < hf.waterLevel + 1.4);
    inst(new THREE.CylinderGeometry(0.05, 0.09, 2.4, 5),
      new THREE.MeshStandardMaterial({ color: 0x7a8f4a, roughness: 1 }), reeds, s => s.h + 1.1 * s.s);
    // Rocks, denser in badlands
    const rocks = place(420, (b, h) => h > hf.waterLevel + 0.3);
    inst(new THREE.DodecahedronGeometry(1.1, 0),
      new THREE.MeshStandardMaterial({ color: 0x8a7a68, roughness: 1, flatShading: true }),
      rocks, s => s.h + 0.3 * s.s);
    this.vegCounts = { broadleaf: broad.length, conifer: con.length, ferns: ferns.length, reeds: reeds.length, rocks: rocks.length };
  }

  _buildPlayer() {
    const g = new THREE.Group();
    const cloth = new THREE.MeshStandardMaterial({ color: 0x8a6f4d, roughness: 0.9, flatShading: true });
    const skin = new THREE.MeshStandardMaterial({ color: 0xc9986a, roughness: 0.8, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x4c4438, roughness: 0.95, flatShading: true });
    const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
    this.parts = {
      torso: add(new THREE.CylinderGeometry(0.30, 0.38, 0.95, 8), cloth, 0, 1.18, 0),
      head: add(new THREE.SphereGeometry(0.27, 10, 8), skin, 0, 1.92, 0),
      hat: add(new THREE.CylinderGeometry(0.46, 0.48, 0.09, 12), dark, 0, 2.10, 0),
      hatTop: add(new THREE.CylinderGeometry(0.27, 0.29, 0.24, 10), dark, 0, 2.24, 0),
      pack: add(new THREE.BoxGeometry(0.52, 0.72, 0.30), dark, 0, 1.25, 0.36),
      armL: add(new THREE.CylinderGeometry(0.11, 0.10, 0.85, 6), cloth, -0.46, 1.18, 0),
      armR: add(new THREE.CylinderGeometry(0.11, 0.10, 0.85, 6), cloth, 0.46, 1.18, 0),
      legL: add(new THREE.CylinderGeometry(0.14, 0.12, 0.85, 6), dark, -0.19, 0.44, 0),
      legR: add(new THREE.CylinderGeometry(0.14, 0.12, 0.85, 6), dark, 0.19, 0.44, 0),
    };
    // Pivot limbs at top for swing
    for (const k of ["armL", "armR", "legL", "legR"]) {
      const m = this.parts[k]; m.geometry.translate(0, -0.36, 0); m.position.y += 0.36;
    }
    this.scene.add(g);
    this.player = { group: g, pos: new THREE.Vector3(), heading: 0, speed: 0, walkCycle: 0, crouch: false };
  }

  _input(canvas) {
    this.keys = new Set(); this.joy = { x: 0, y: 0, active: false, id: null };
    this.look = { id: null, lx: 0, ly: 0 };
    addEventListener("keydown", e => { this.keys.add(e.code); if (e.code === "KeyC") this.player.crouch = !this.player.crouch; });
    addEventListener("keyup", e => this.keys.delete(e.code));
    canvas.style.touchAction = "none";
    const stick = this.hud?.stick;
    canvas.addEventListener("pointerdown", e => {
      canvas.setPointerCapture(e.pointerId);
      if (e.pointerType === "touch" && e.clientX < innerWidth * 0.45 && !this.joy.active) {
        this.joy.active = true; this.joy.id = e.pointerId; this.joy.ox = e.clientX; this.joy.oy = e.clientY;
        if (stick) { stick.hidden = false; stick.style.left = (e.clientX - 55) + "px"; stick.style.top = (e.clientY - 55) + "px"; }
      } else { this.look.id = e.pointerId; this.look.lx = e.clientX; this.look.ly = e.clientY; }
    });
    canvas.addEventListener("pointermove", e => {
      if (this.joy.active && e.pointerId === this.joy.id) {
        let dx = (e.clientX - this.joy.ox) / 48, dy = (e.clientY - this.joy.oy) / 48;
        const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
        this.joy.x = dx; this.joy.y = dy;
        const knob = stick?.querySelector(".terra-stick-knob");
        if (knob) knob.style.transform = `translate(${dx * 34}px, ${dy * 34}px)`;
      } else if (e.pointerId === this.look.id) {
        this.camYaw -= (e.clientX - this.look.lx) * 0.0052;
        this.camPitch = THREE.MathUtils.clamp(this.camPitch + (e.clientY - this.look.ly) * 0.004, -0.12, 1.15);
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

  _snapPlayerToGround() {
    const p = this.player;
    p.pos.y = Math.max(this.heightfield.heightAt(p.pos.x, p.pos.z), this.heightfield.waterLevel - 0.9);
    p.group.position.copy(p.pos);
  }

  _updatePlayer(dt) {
    const p = this.player, k = this.keys;
    let ix = this.joy.x, iz = -this.joy.y;
    if (k.has("KeyW") || k.has("ArrowUp")) iz += 1;
    if (k.has("KeyS") || k.has("ArrowDown")) iz -= 1;
    if (k.has("KeyA") || k.has("ArrowLeft")) ix -= 1;
    if (k.has("KeyD") || k.has("ArrowRight")) ix += 1;
    const mag = Math.min(1, Math.hypot(ix, iz));
    const run = k.has("ShiftLeft") || k.has("ShiftRight") || mag > 0.92;
    const inWater = p.pos.y < this.heightfield.waterLevel - 0.25;
    const maxSpeed = p.crouch ? 2.0 : inWater ? 2.6 : run ? 8.5 : 4.6;
    if (mag > 0.05) {
      const ang = Math.atan2(ix, iz) + this.camYaw + Math.PI;
      // desired heading in world space (0 = facing -z... heading measured atan2(x,z) style below)
      const target = Math.atan2(Math.sin(ang), Math.cos(ang));
      let d = target - p.heading;
      while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
      p.heading += d * Math.min(1, dt * 10);
      p.speed = lerp(p.speed, maxSpeed * mag, Math.min(1, dt * 6));
    } else p.speed = lerp(p.speed, 0, Math.min(1, dt * 8));
    p.pos.x += Math.sin(p.heading) * p.speed * dt;
    p.pos.z += Math.cos(p.heading) * p.speed * dt;
    const lim = this.heightfield.size / 2 - 30;
    p.pos.x = THREE.MathUtils.clamp(p.pos.x, -lim, lim);
    p.pos.z = THREE.MathUtils.clamp(p.pos.z, -lim, lim);
    this._snapPlayerToGround();
    p.group.rotation.y = p.heading;
    // Walk animation (procedural)
    p.walkCycle += dt * (2.2 + p.speed * 1.35) * (p.speed > 0.15 ? 1 : 0);
    const sw = Math.sin(p.walkCycle) * Math.min(0.65, p.speed * 0.11);
    this.parts.legL.rotation.x = sw; this.parts.legR.rotation.x = -sw;
    this.parts.armL.rotation.x = -sw * 0.8; this.parts.armR.rotation.x = sw * 0.8;
    p.group.position.y += Math.abs(Math.sin(p.walkCycle)) * 0.07 * Math.min(1, p.speed / 4);
    p.group.scale.y = p.crouch ? 0.78 : 1;
    // Camera follow
    const dist = this.camDist || 11;
    const cx = p.pos.x + Math.sin(this.camYaw) * Math.cos(this.camPitch) * dist;
    const cz = p.pos.z + Math.cos(this.camYaw) * Math.cos(this.camPitch) * dist;
    const cy = Math.max(p.pos.y + 2.2 + Math.sin(this.camPitch) * dist,
      this.heightfield.heightAt(cx, cz) + 1.2);
    this.camera.position.lerp(new THREE.Vector3(cx, cy, cz), Math.min(1, dt * 7));
    this.camera.lookAt(p.pos.x, p.pos.y + 2.0, p.pos.z);
    this.sky.position.copy(this.camera.position);
  }

  _updateSky() {
    const t = this.clock.time, { elevation, azimuth } = sunAngles(t);
    const sky = skyAt(elevation);
    this.skyMat.uniforms.top.value.copy(sky.top);
    this.skyMat.uniforms.hor.value.copy(sky.hor);
    this.scene.fog.color.copy(sky.fog);
    this.scene.fog.near = elevation < -0.05 ? 90 : 180;
    this.scene.fog.far = elevation < -0.05 ? 620 : 1150;
    const p = this.player.pos;
    const sunDir = new THREE.Vector3(Math.cos(azimuth) * 0.85, Math.max(elevation, -0.4), Math.sin(azimuth) * 0.55).normalize();
    this.sun.position.copy(p).addScaledVector(sunDir, 320);
    this.sun.target.position.copy(p);
    this.sun.color.copy(sky.sun); this.sun.intensity = sky.si;
    this.sun.castShadow = elevation > 0.02;
    this.hemi.color.copy(sky.hor); this.hemi.intensity = sky.hi;
    this.moon.intensity = elevation < -0.08 ? 0.5 : 0;
    this.moon.position.set(p.x - sunDir.x * 300, p.y + 260, p.z - sunDir.z * 300);
    this.starMat.opacity = THREE.MathUtils.clamp((-elevation - 0.04) * 3.2, 0, 0.95);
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
      player: { x: +this.player.pos.x.toFixed(1), y: +this.player.pos.y.toFixed(1), z: +this.player.pos.z.toFixed(1) },
      biome: this.heightfield.biomeAt(this.player.pos.x, this.player.pos.z), vegetation: this.vegCounts };
  }
}

export function createEngine(opts) { return new Engine(opts); }
export { Clock, phaseForTime, formatTime, Heightfield, riverCenterX };
