// Terra Engine core: renderer, chunked terrain, sky/clock, vegetation,
// water, third-person player, touch + keyboard/mouse input. Phase 0.
import * as THREE from "three";
import { Clock, phaseForTime, formatTime, sunAngles } from "./clock.js";
import { Heightfield, hash2, fbm, riverCenterX } from "./terrain.js";
import { tankStep, angleLerp, waterMode, waterSpeedScale, slopeSpeedScale } from "./controls.js";
import { TerraAudio } from "./audio.js";

const BIOME_COLORS = {
  river: [0.45, 0.42, 0.30], floodplain: [0.30, 0.48, 0.20], forest: [0.17, 0.34, 0.17],
  woodland: [0.28, 0.45, 0.20], riparian: [0.26, 0.46, 0.22], swamp: [0.22, 0.36, 0.20],
  badlands: [0.62, 0.50, 0.38],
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

// Character appearance options (engine-level; games may override via
// world.appearance). Values are hex colors or style ids; saved in save slot.
export const APPEARANCE_GROUPS = [
  { id:"body", label:"Body", options:[
    {value:"male",label:"Male"},{value:"female",label:"Female"} ] },
  { id:"skin", label:"Skin", options:[
    ["#f2c9a4","Light"],["#e0ac82","Warm"],["#c98a5e","Tan"],["#a96a42","Brown"],["#7d4c2c","Deep"],["#54331e","Rich"]
  ].map(([value,label])=>({value,label,color:value})) },
  { id:"hairStyle", label:"Hair style", options:[
    {value:"cap",label:"Short"},{value:"bun",label:"Bun"},{value:"mohawk",label:"Mohawk"},{value:"bald",label:"Bald"} ] },
  { id:"hair", label:"Hair color", options:[
    ["#2e241c","Black"],["#5a3d24","Brown"],["#8a5a2e","Auburn"],["#c9a44e","Blond"],["#b8b4ac","Gray"],["#7a3b2e","Red"]
  ].map(([value,label])=>({value,label,color:value})) },
  { id:"hatStyle", label:"Hat", options:[
    {value:"brim",label:"Field hat"},{value:"cap",label:"Cap"},{value:"none",label:"No hat"} ] },
  { id:"hat", label:"Hat color", options:[
    ["#a8895c","Tan"],["#7d8b5a","Olive"],["#8a4a38","Rust"],["#44586e","Slate"],["#e8dfc8","Cream"]
  ].map(([value,label])=>({value,label,color:value})) },
  { id:"shirt", label:"Shirt", options:[
    ["#7d8b5a","Olive"],["#44586e","Slate"],["#9c4a38","Rust"],["#c9a44e","Mustard"],["#e8dfc8","Cream"],["#5d4a6e","Plum"]
  ].map(([value,label])=>({value,label,color:value})) },
  { id:"pants", label:"Pants", options:[
    ["#5d5244","Brown"],["#3d4654","Charcoal"],["#6e5a3a","Khaki"],["#44586e","Denim"],["#7a3b2e","Brick"]
  ].map(([value,label])=>({value,label,color:value})) },
  { id:"shoes", label:"Shoes", options:[
    ["#4a3524","Boots"],["#22201e","Black"],["#8a5a34","Tan"],["#e8dfc8","Canvas"]
  ].map(([value,label])=>({value,label,color:value})) },
  { id:"scarf", label:"Scarf", options:[
    ["#9c4a38","Rust"],["#c9a44e","Mustard"],["#44586e","Slate"],["#7d8b5a","Olive"],["#b85a78","Rose"]
  ].map(([value,label])=>({value,label,color:value})) },
  { id:"pack", label:"Backpack", options:[
    ["#8a5a34","Brown"],["#7d8b5a","Olive"],["#9c4a38","Rust"],["#44586e","Slate"],["#5d4a6e","Plum"]
  ].map(([value,label])=>({value,label,color:value})) },
];
export const DEFAULT_APPEARANCE = { body:"male", skin:"#c98a5e", hairStyle:"cap", hair:"#2e241c",
  hatStyle:"brim", hat:"#a8895c", shirt:"#7d8b5a", pants:"#5d5244",
  shoes:"#4a3524", scarf:"#9c4a38", pack:"#8a5a34" };

// Species roster (Hell Creek Formation; evidence vs inference in
// hell-creek/RESEARCH.md). Model params drive one parametric builder:
// body plan + signature feature, so a new species is data, not code.
// call: boom=closed-mouth low-frequency (inference from living
// archosaurs), honk, chirp, rumble, hiss, trill.
export const SPECIES = {
  triceratops: { name:"Triceratops", plan:"quad", len:8.5, h:2.9, color:0x77694f, accent:0x86754f, feature:"frill", speed:1.35, alarm:20, call:"boom", note:"Low browser; beak crops, dental batteries shear. Horns/frill: display and rival contests first, defense second." },
  torosaurus: { name:"Torosaurus", plan:"quad", len:8.8, h:2.9, color:0x6e6250, accent:0x7d6c52, feature:"frill-long", speed:1.3, alarm:20, call:"boom", note:"Rare, huge fenestrated frill. Whether it is its own genus or an old Triceratops is still argued — our journal says so." },
  leptoceratops: { name:"Leptoceratops", plan:"quad", len:2.0, h:0.9, color:0x8a7a5c, accent:0x9a8a6c, feature:"frill-small", speed:1.6, alarm:14, call:"chirp", note:"Small hornless ceratopsian, ~2 m; probably browsed low and bolted for cover." },
  edmontosaurus: { name:"Edmontosaurus", plan:"quad", len:12, h:3.4, color:0x7a6a4a, accent:0x5f7a52, feature:"duckbill", speed:1.7, alarm:26, flee:true, call:"honk", note:"Enormous duck-billed hadrosaur, among the commonest Hell Creek herbivores; likely herds/family groups. Healed T. rex bite on a tail proves it was hunted alive." },
  ankylosaurus: { name:"Ankylosaurus", plan:"quad", len:7.5, h:1.7, color:0x5d5a44, accent:0x4a4636, feature:"armor-club", speed:0.8, alarm:12, call:"groan", note:"Heavily armored low browser with a fused tail club; scant fossils, unhurried. Nearly impossible to startle." },
  pachycephalosaurus: { name:"Pachycephalosaurus", plan:"biped", len:4.5, h:1.9, color:0x8a6a52, accent:0xd8cdb4, feature:"dome", speed:2.0, alarm:16, flee:true, call:"chirp", note:"Dome skull up to ~22 cm thick; combat injuries fit flank-butting/display more than head-on ramming." },
  thescelosaurus: { name:"Thescelosaurus", plan:"biped", len:3.4, h:1.2, color:0x7d8b5a, accent:0xa8b07a, feature:"beak", speed:2.6, alarm:15, flee:true, call:"chirp", note:"Small beaked ornithopod, common in the record; quick, everywhere — the tutorial animal." },
  struthiomimus: { name:"Struthiomimus", plan:"biped", len:4.2, h:2.0, color:0x9a8a6c, accent:0x6e5a3a, feature:"ostrich", speed:3.4, alarm:24, flee:true, call:"trill", note:"Ostrich-mimic ornithomimid (S. sedens in Hell Creek); long legs, toothless beak, likely omnivore. Skittish flock." },
  anzu: { name:"Anzu", plan:"biped", len:3.5, h:1.8, color:0x6e5a6e, accent:0xc9a44e, feature:"crest-beak", speed:2.2, alarm:16, flee:true, call:"trill", note:"Caenagnathid 'chicken from hell': crest, toothless beak, feathered arms (inference from relatives)." },
  tyrannosaurus: { name:"Tyrannosaurus rex", plan:"theropod", len:12, h:3.8, color:0x6b5a44, accent:0x4a3d2c, feature:"rex", speed:1.9, alarm:30, predator:true, call:"rumble", note:"Solitary apex predator, bone-crushing jaws. Crepuscular patrols are inference; no roar — low closed-mouth rumble is the archosaur-consistent guess." },
  dakotaraptor: { name:"Dakotaraptor", plan:"theropod", len:5.5, h:1.9, color:0x5a4a3a, accent:0x8a6a4a, feature:"raptor", speed:3.0, alarm:20, predator:true, call:"hiss", note:"Giant dromaeosaur, feathered (quill knobs on the arm). Pair hunting is inference." },
  acheroraptor: { name:"Acheroraptor", plan:"theropod", len:2.3, h:0.9, color:0x7a5a3a, accent:0xc98a5e, feature:"raptor", speed:3.2, alarm:14, predator:true, nocturnal:true, call:"chirp", note:"Small velociraptorine, common teeth in Hell Creek; dusk/night hunter here is inference." },
  quetzalcoatlus: { name:"Giant azhdarchid", plan:"pterosaur", len:6, h:3.2, color:0xb8a888, accent:0x9c4a38, feature:"wings", speed:2.4, alarm:22, soar:true, call:"groan", note:"Azhdarchid pterosaur, giraffe-tall on the ground, ~10 m wingspan. Hell Creek material is fragmentary; Quetzalcoatlus itself is Texan — labelled inference." },
  borealosuchus: { name:"Borealosuchus", plan:"croc", len:3.2, h:0.6, color:0x4d5c3a, accent:0x3a4630, feature:"snout", speed:0.7, alarm:12, aquatic:true, call:"groan", note:"Common Hell Creek crocodylian; basking and ambush stillness, like living relatives." },
  basilemys: { name:"Basilemys", plan:"turtle", len:1.5, h:0.6, color:0x6e6a4a, accent:0x8a7a52, feature:"shell", speed:0.35, alarm:8, call:"groan", note:"Thick-shelled terrestrial tortoise-like turtle, ~1.5 m; slow riverbank presence." },
  alphadon: { name:"Alphadon", plan:"mammal", len:0.5, h:0.25, color:0x8a7a6a, accent:0xd8cdb4, feature:"ears", speed:1.8, alarm:10, flee:true, nocturnal:true, call:"chirp", note:"Opossum-like early mammal; nocturnal forest floor, findable after dark." },
  avisaurus: { name:"Avisaurus", plan:"bird", len:0.9, h:0.5, color:0x44586e, accent:0xc9a44e, feature:"wings-small", speed:4.5, alarm:18, flock:true, call:"trill", note:"Early bird of the canopy; dawn chorus and dusk flocks are inference from living birds." },
  gar: { name:"Gar", plan:"fish", len:1.2, h:0.3, color:0x5a6e52, accent:0xa8b07a, feature:"snout-fish", speed:1.2, alarm:6, aquatic:true, call:null, note:"Armored river fish; surface rolls and jumps at dusk." },
};
const AGE_SCALE = { adult: 1, juvenile: 0.55, baby: 0.3 };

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

    this.lampOn = false; this.caveDark = 0; this.inCave = false;
    this._buildSky(); this._buildTerrain(); this._buildWater(); this._buildVegetation(); this._buildHabitats(); this._buildCave(); this._buildPlayer(); this._initInventory(); this._buildFauna(); this._buildSmallLife();
    this._visited = new Set(); this._discovered = new Set(); this._mapOpen = false;
    this.audio = new TerraAudio();
    const startAudio = () => this.audio.start();
    addEventListener("pointerdown", startAudio); addEventListener("keydown", startAudio);
    addEventListener("touchend", startAudio);
    this.hud?.setMuteHandler?.(() => { this.audio.start(); this.audio.setMuted(!this.audio.muted); return this.audio.muted; }, this.audio.muted);
    this._input(canvas);
    this.resize(); addEventListener("resize", () => this.resize());

    // Restore save (position/time) unless ?reset or explicit ?time=
    this.spawn = world.spawn || { x: 0, z: 300, heading: 0 };
    this.player.pos.set(this.spawn.x, 0, this.spawn.z);
    this.player.heading = THREE.MathUtils.degToRad(this.spawn.heading || 0);
    this.camYaw = this.player.heading + Math.PI; this.camPitch = 0.30; this.pitchOffset = 0; this.lookTimer = 0; this.camDist = 10;
    if (params.at) { const [ax, az, ah] = String(params.at).split(",").map(Number);
      if (Number.isFinite(ax) && Number.isFinite(az)) { this.player.pos.set(ax, 0, az);
        if (Number.isFinite(ah)) { this.player.heading = ah; this.camYaw = ah + Math.PI; } } }
    if (params.lamp) this.setLamp(true);
    if (params.reset && saveSystem) saveSystem.clear();
    const saved = (!params.reset && params.time == null && saveSystem) ? saveSystem.load() : null;
    if (saved?.core) {
      const c = saved.core;
      if (c.pos) this.player.pos.set(c.pos.x, 0, c.pos.z);
      if (c.heading != null) { this.player.heading = c.heading; this.camYaw = c.heading + Math.PI; }
      this.clock.restore(c.clock);
      if (c.lamp && !params.lamp) this.setLamp(true);
      if (c.notes) this.notes = c.notes;
      if (Array.isArray(c.photos)) this.photos = c.photos;
      if (c.equipped) this.equip(c.equipped);
      if (c.appearance) this.applyAppearance(c.appearance, false);
      if (Array.isArray(c.seenGear)) this._seenGear = new Set(c.seenGear);
      if (Array.isArray(c.visited)) this._visited = new Set(c.visited);
      if (Array.isArray(c.discovered)) this._discovered = new Set(c.discovered);
    }
    this._snapPlayerToGround();
    this._markVisited(true);
    if (Math.hypot(this.player.pos.x - this.spawn.x, this.player.pos.z - this.spawn.z) > 220)
      { this._verbMsg = "Lost? Tap Map (top right, or M) — the arrow is you, the dotted line is Triceratops track sign from where you started"; this._verbMsgT = 9; }
    this.caveDark = this.caveDarkAt(this.player.pos.x, this.player.pos.z); // no daylight fade-in if spawning inside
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
      heading: +this.player.heading.toFixed(3), clock: this.clock.serialize(), lamp: !!this.lampOn,
      equipped: this.equipped, notes: this.notes || "", photos: this.photos || [],
      appearance: this.appearance, seenGear: [...(this._seenGear || [])],
      visited: [...(this._visited || [])], discovered: [...(this._discovered || [])],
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
    const size = this.heightfield.size, chunks = Math.max(4, Math.round(size / 512)), chunk = size / chunks, seg = 44; // chunked, frustum-culled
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
        let [r, g, b] = BIOME_COLORS[biome] || BIOME_COLORS.floodplain;
        let v = 0.88 + fbm(x * 0.02, z * 0.02, 55) * 0.28;
        if (biome === "forest") v *= 0.82; // shaded forest floor / leaf litter
        if (h < this.heightfield.waterLevel + 0.9) { r = 0.55; g = 0.48; b = 0.34; } // muddy/sandy banks
        if (biome === "swamp") { r = 0.30; g = 0.38; b = 0.22; } // dark wet swamp soil
        const cv = this.world.cave;
        if (cv && Math.hypot(x - cv.x, z - cv.z) < (cv.floorRadius ?? 58)) { r = 0.34; g = 0.29; b = 0.22; } // cave earth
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
    // Clustered placement (Dec 28 build-out): density fields, not uniform
    // scatter — dense forest stands with understory, open meadow/prairie,
    // riparian corridors along every water body, sparse badlands.
    // accept() may return a probability 0..1.
    const hf = this.heightfield, dummy = new THREE.Object3D(), col = new THREE.Color();
    const dens = Math.min(2.2, (hf.size / 2048) ** 2 * 0.82); // keep density as world grows
    const cave = this.world.cave;
    const inCaveDisc = (x, z) => cave && Math.hypot(x - cave.x, z - cave.z) < (cave.floorRadius ?? 58) + 4;
    // Grazing clearings: herds crop/break down tall growth where they
    // feed, so graze grounds stay open sightlines (also findability).
    const clearings = (this.world.fauna || []).map(f => f.homeRange?.graze).filter(Boolean);
    const inClearing = (x, z) => clearings.some(([cx, cz]) => Math.hypot(x - cx, z - cz) < 46);
    const place = (count, accept, tall = false) => {
      const out = []; let guard = count * 60;
      while (out.length < count && guard-- > 0) {
        const x = (hash2(guard, 11) - 0.5) * hf.size * 0.94;
        const z = (hash2(guard, 23) - 0.5) * hf.size * 0.94;
        if (inCaveDisc(x, z) || (tall && inClearing(x, z))) continue;
        const h = hf.heightAt(x, z), biome = hf.biomeAt(x, z, h);
        const a = accept(biome, h, x, z);
        if (a === true || (typeof a === "number" && a > 0 && hash2(guard, 99) < a))
          out.push({ x, z, h, s: 0.6 + hash2(guard, 37) * 1.1, sy: 0.75 + hash2(guard, 43) * 0.9, r: hash2(guard, 41) * Math.PI * 2, tilt: (hash2(guard, 47) - 0.5) * 0.14 });
      }
      return out;
    };
    const inst = (geo, mat, spots, yFn, colorFn, shadow = true) => {
      const m = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
      spots.forEach((s, i) => {
        dummy.position.set(s.x, yFn(s), s.z); dummy.rotation.set(s.tilt || 0, s.r, (s.tilt || 0) * 0.7);
        dummy.scale.set(s.s, s.s * (s.sy || 1), s.s); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
        if (colorFn) m.setColorAt(i, colorFn(s, col));
      });
      m.castShadow = shadow; m.receiveShadow = true; m.instanceMatrix.needsUpdate = true;
      this.scene.add(m); return m;
    };
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1, flatShading: true });
    const leafMat = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true });
    const fd = (x, z) => hf.forestDensityAt(x, z);
    const dry = h => h > hf.waterLevel + 0.9;

    // Broadleaf canopy trees: probability tracks the forest-density field,
    // so stands are dense, edges thin out, meadow stays open (sightlines).
    const broad = place(Math.round(1850*dens), (b, h, x, z) => dry(h) && b !== "badlands" &&
      Math.pow(Math.max(0, fd(x, z) - 0.34) / 0.66, 1.6) * 1.15, true);
    inst(new THREE.CylinderGeometry(0.28, 0.5, 4.6, 6), trunkMat, broad, s => s.h + 2.3 * s.s);
    inst(new THREE.IcosahedronGeometry(2.9, 0), leafMat, broad, s => s.h + 6.4 * s.s,
      (s, c) => c.setHSL(0.23 + hash2(s.x, s.z) * 0.13, 0.45 + hash2(s.z, s.x) * 0.25, 0.16 + hash2(s.z, s.x) * 0.15));
    // Conifers: forest bench + a sparse badlands fringe, own cluster field.
    const con = place(Math.round(920*dens), (b, h, x, z) => dry(h) &&
      (b === "badlands" ? 0.10 : Math.pow(Math.max(0, fd(x, z) - 0.42) / 0.58, 1.8) *
        (0.35 + fbm(x * 0.002, z * 0.002, 77) * 0.9)), true);
    inst(new THREE.CylinderGeometry(0.22, 0.4, 3.4, 6), trunkMat, con, s => s.h + 1.7 * s.s);
    // Metasequoia (dawn redwood): tall, feathery, layered cone tiers.
    inst(new THREE.ConeGeometry(2.1, 7.5, 7), leafMat, con, s => s.h + 6.6 * s.s,
      (s, c) => c.setHSL(0.30 + hash2(s.x, s.z) * 0.09, 0.4 + hash2(s.z, s.x) * 0.2, 0.18 + hash2(s.x, s.z) * 0.15));
    inst(new THREE.ConeGeometry(1.25, 4.6, 7), leafMat, con, s => s.h + 10.2 * s.s,
      (s, c) => c.setHSL(0.31 + hash2(s.z, s.x) * 0.08, 0.42, 0.22 + hash2(s.x, s.z) * 0.13));
    // Araucaria: straight trunk, umbrella crown — upland/badlands fringe.
    const arau = place(Math.round(110*dens), (b, h, x, z) => dry(h) && (b === "badlands" ? 0.5 :
      fd(x, z) > 0.5 && fbm(x * 0.0022, z * 0.0022, 113) > 0.6 ? 0.7 : false), true);
    inst(new THREE.CylinderGeometry(0.2, 0.38, 8.5, 6), trunkMat, arau, s => s.h + 4.2 * s.s);
    const arauTop = new THREE.CylinderGeometry(0.25, 3.0, 1.1, 9);
    inst(arauTop, leafMat, arau, s => s.h + 8.9 * s.s,
      (s, c) => c.setHSL(0.35 + hash2(s.x, s.z) * 0.05, 0.45, 0.24 + hash2(s.z, s.x) * 0.1));
    // Willow-like riparian trees: leaning trunks, wide droopy crowns,
    // only near water (river, creeks, lake shores).
    const willows = place(Math.round(420*dens), (b, h, x, z) => {
      if (h < hf.waterLevel + 0.35 || h > hf.waterLevel + 7) return false;
      const wd = hf.waterDistAt(x, z);
      return wd < 34 ? Math.max(0, 1 - wd / 34) * 0.95 : false;
    }, true);
    willows.forEach(s => { s.tilt = 0.10 + hash2(s.x, s.z) * 0.22; });
    inst(new THREE.CylinderGeometry(0.24, 0.46, 4.2, 6), trunkMat, willows, s => s.h + 2.0 * s.s);
    const willowCrown = new THREE.IcosahedronGeometry(3.1, 0); willowCrown.scale(1.25, 0.58, 1.25);
    inst(willowCrown, leafMat, willows, s => s.h + 4.9 * s.s,
      (s, c) => c.setHSL(0.26 + hash2(s.x, s.z) * 0.07, 0.48, 0.28 + hash2(s.z, s.x) * 0.14));
    // Ferns: forest understory + riparian, thinning into open land.
    const ferns = place(Math.round(4600*dens), (b, h, x, z) => h > hf.waterLevel + 0.5 && b !== "badlands" &&
      (0.18 + fd(x, z) * 0.95 + (b === "riparian" ? 0.35 : 0)));
    const fernGeo = new THREE.ConeGeometry(1.55, 0.72, 7); fernGeo.scale(1, 1, 0.72);
    inst(fernGeo, leafMat, ferns, s => s.h + 0.30 * s.s,
      (s, c) => c.setHSL(0.27 + hash2(s.x, s.z) * 0.10, 0.55, 0.20 + hash2(s.z, s.x) * 0.13), false);
    // Fern/shrub groundcover on the open floodplain. NO grass: Hell Creek
    // is pre-grassland (Smithsonian); open ground was fern + low angiosperm
    // shrub, and Johnson found no evidence of fern prairies either — so
    // open areas stay modest clearings inside a mostly forested plain.
    const grass = place(Math.round(4600*dens), (b, h, x, z) => h > hf.waterLevel + 0.6 &&
      (b === "floodplain" ? 0.95 : b === "woodland" ? 0.5 : b === "riparian" || b === "swamp" ? 0.45 : 0.06));
    const grassGeo = new THREE.ConeGeometry(0.62, 0.8, 5); grassGeo.scale(1.15, 1, 0.8);
    inst(grassGeo, leafMat, grass, s => s.h + 0.34 * s.s,
      (s, c) => c.setHSL(0.24 + hash2(s.x, s.z) * 0.10, 0.52, 0.23 + hash2(s.z, s.x) * 0.13), false);
    // Cycads: open prairie/floodplain accents.
    const cycads = place(Math.round(240*dens), (b, h) => (b === "floodplain" || b === "woodland" || b === "riparian") && h > hf.waterLevel + 0.8);
    inst(new THREE.CylinderGeometry(0.22, 0.34, 1.6, 7), trunkMat, cycads, s => s.h + 0.8 * s.s);
    inst(new THREE.CylinderGeometry(0.18, 2.15, 0.75, 9), leafMat, cycads, s => s.h + 1.85 * s.s,
      (s, c) => c.setHSL(0.34 + hash2(s.x, s.z) * 0.05, 0.5, 0.26 + hash2(s.z, s.x) * 0.12));
    // Bushes peak at the forest edge (intermediate density).
    const bushes = place(Math.round(620*dens), (b, h, x, z) => h > hf.waterLevel + 0.6 && b !== "river" &&
      Math.max(0.08, 1 - Math.abs(fd(x, z) - 0.5) * 2.4));
    const bushGeo = new THREE.IcosahedronGeometry(1.05, 0); bushGeo.scale(1.25, 0.62, 1);
    inst(bushGeo, leafMat, bushes, s => s.h + 0.55 * s.s,
      (s, c) => c.setHSL(0.24 + hash2(s.x, s.z) * 0.14, 0.45, 0.22 + hash2(s.z, s.x) * 0.16));
    // Fallen logs in the forest: horizontal trunks, mossy tops.
    const logs = place(Math.round(150*dens), (b, h, x, z) => dry(h) && Math.pow(Math.max(0, fd(x, z) - 0.4) / 0.6, 1.5));
    const logGeo = new THREE.CylinderGeometry(0.34, 0.42, 6.5, 7); logGeo.rotateZ(Math.PI / 2);
    inst(logGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }),
      logs, s => s.h + 0.36 * s.s,
      (s, c) => c.setHSL(0.08, 0.32, 0.26 + hash2(s.x, s.z) * 0.14));
    // Dead snags: bare tilted trunks, pale gray.
    const snags = place(Math.round(90*dens), (b, h) => h > hf.waterLevel + 1);
    snags.forEach(s => { s.tilt = 0.12 + hash2(s.x, s.z) * 0.3; });
    inst(new THREE.CylinderGeometry(0.07, 0.30, 5.2, 6),
      new THREE.MeshStandardMaterial({ color: 0x9a938a, roughness: 1, flatShading: true }),
      snags, s => s.h + 2.4 * s.s);
    // Horsetail stands along every bank (Equisetum: jointed green stems,
    // classic Hell Creek water-edge plant) + taxodium "knees" in swamp.
    const reeds = place(Math.round(1100*dens), (b, h, x, z) => h > hf.waterLevel - 0.4 && h < hf.waterLevel + 1.5 &&
      hf.waterDistAt(x, z) < 26);
    inst(new THREE.CylinderGeometry(0.045, 0.075, 2.1, 6),
      new THREE.MeshStandardMaterial({ color: 0x4f7d3a, roughness: 1 }), reeds, s => s.h + 0.95 * s.s, null, false);
    const knees = place(Math.round(260*dens), (b, h) => b === "swamp" && h > hf.waterLevel - 0.2);
    inst(new THREE.ConeGeometry(0.34, 1.15, 7), trunkMat, knees, s => s.h + 0.5 * s.s);
    // Rocks cluster in badlands and along creek banks; sparse in meadow.
    const rocks = place(Math.round(430*dens), (b, h, x, z) => h > hf.waterLevel + 0.3 &&
      (b === "badlands" ? 0.95 : hf.waterDistAt(x, z) < 24 ? 0.4 :
       fbm(x * 0.003, z * 0.003, 91) > 0.62 ? 0.5 : 0.07));
    inst(new THREE.DodecahedronGeometry(1.1, 0),
      new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }),
      rocks, s => s.h + 0.3 * s.s,
      (s, c) => c.setHSL(0.07 + hash2(s.x, s.z) * 0.05, 0.12 + hash2(s.z, s.x) * 0.18, 0.34 + hash2(s.x, s.z) * 0.24));
    this.vegCounts = { broadleaf: broad.length, conifer: con.length, willows: willows.length,
      ferns: ferns.length, groundcover: grass.length, cycads: cycads.length, bushes: bushes.length,
      logs: logs.length, snags: snags.length, horsetails: reeds.length, cypressKnees: knees.length, rocks: rocks.length };
    // Collision: spatial hash, circle colliders for trunks/boulders/logs
    // with slide-around; ferns/bushes/grass soft pass-through.
    this.colliders = [];
    const addCol = (spots, r) => spots.forEach(s => this.colliders.push({ x: s.x, z: s.z, r: r * s.s }));
    addCol(broad, 0.62); addCol(con, 0.55); addCol(arau, 0.5); addCol(willows, 0.58); addCol(cycads, 0.48);
    addCol(snags, 0.42); addCol(rocks, 1.05);
    logs.forEach(s => { // two circles along the log's length
      const dx = Math.cos(s.r) * 2.1 * s.s, dz = -Math.sin(s.r) * 2.1 * s.s;
      this.colliders.push({ x: s.x + dx, z: s.z + dz, r: 0.55 * s.s });
      this.colliders.push({ x: s.x - dx, z: s.z - dz, r: 0.55 * s.s });
    });
    this.softSpots = [];
    ferns.forEach(s => this.softSpots.push({ x: s.x, z: s.z, r: 1.3 * s.s }));
    bushes.forEach(s => this.softSpots.push({ x: s.x, z: s.z, r: 1.1 * s.s }));
    const CELL = 8; this._cell = CELL;
    const hash = list => { const m = new Map();
      for (const c of list) { const key = Math.floor(c.x / CELL) + "," + Math.floor(c.z / CELL);
        if (!m.has(key)) m.set(key, []); m.get(key).push(c); } return m; };
    this._colHash = hash(this.colliders); this._softHash = hash(this.softSpots);
  }

  _buildHabitats() {
    // Habitats with purpose (research steering, Dec 28): nesting levee,
    // hiding thicket log jam, drinking shore. Props only — animal use
    // arrives with Phase 1 entities reading world.habitats.
    const hf = this.heightfield, g = new THREE.Group();
    const sandMat = new THREE.MeshStandardMaterial({ color: 0xc2a878, roughness: 1, flatShading: true });
    const eggMat = new THREE.MeshStandardMaterial({ color: 0xe6dcc4, roughness: 0.85, flatShading: true });
    for (const hab of this.world.habitats || []) {
      const y = hf.heightAt(hab.x, hab.z);
      if (hab.kind === "nesting") {
        const disc = new THREE.Mesh(new THREE.CircleGeometry(26, 22), sandMat);
        disc.rotation.x = -Math.PI / 2; disc.position.set(hab.x, y + 0.12, hab.z);
        disc.receiveShadow = true; g.add(disc);
        for (let i = 0; i < 9; i++) {
          const nx = hab.x + (hash2(i, 401) - 0.5) * 34, nz = hab.z + (hash2(i, 402) - 0.5) * 34;
          const ny = hf.heightAt(nx, nz);
          const mound = new THREE.Mesh(new THREE.SphereGeometry(2.1, 10, 7), sandMat);
          mound.scale.y = 0.34; mound.position.set(nx, ny + 0.15, nz);
          mound.castShadow = mound.receiveShadow = true; g.add(mound);
          for (let e = 0; e < 4; e++) {
            const egg = new THREE.Mesh(new THREE.SphereGeometry(0.34, 8, 7), eggMat);
            egg.scale.y = 1.25;
            egg.position.set(nx + (hash2(i * 7 + e, 403) - 0.5) * 1.7, ny + 0.72, nz + (hash2(i * 7 + e, 404) - 0.5) * 1.7);
            egg.castShadow = true; g.add(egg);
          }
        }
      } else if (hab.kind === "thicket") {
        // Log jam: jumbled fallen trunks inside dense fern/cycad understory.
        const logMat = new THREE.MeshStandardMaterial({ color: 0x6e5136, roughness: 1, flatShading: true });
        for (let i = 0; i < 14; i++) {
          const lx = hab.x + (hash2(i, 411) - 0.5) * 30, lz = hab.z + (hash2(i, 412) - 0.5) * 30;
          const log = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.46, 7.5, 7), logMat);
          log.position.set(lx, hf.heightAt(lx, lz) + 0.4 + (i % 3) * 0.35, lz);
          log.rotation.set(Math.PI / 2, 0, hash2(i, 413) * Math.PI);
          log.castShadow = log.receiveShadow = true; g.add(log);
          this.colliders?.push({ x: lx, z: lz, r: 1.1 });
        }
        if (this._colHash) { // refresh hash with log-jam colliders
          const CELL = this._cell, m = new Map();
          for (const c of this.colliders) { const key = Math.floor(c.x / CELL) + "," + Math.floor(c.z / CELL);
            if (!m.has(key)) m.set(key, []); m.get(key).push(c); }
          this._colHash = m;
        }
      } else if (hab.kind === "drinking") {
        const disc = new THREE.Mesh(new THREE.CircleGeometry(20, 20), sandMat);
        disc.rotation.x = -Math.PI / 2; disc.position.set(hab.x, y + 0.1, hab.z);
        disc.receiveShadow = true; g.add(disc);
      }
    }
    this.scene.add(g);
  }

  // --- Inventory / explorer gear (engine-level, data-driven) ---
  // Items come from world.items; games add gear as data. Unlimited carry
  // for now (Akito ruling). Equipped item is visible on the character;
  // hotbar 1-4 / tap selects, item key uses it.
  _initInventory() {
    this.items = this.world.items || [];
    this.equipped = this.items[0]?.id || null;
    this.notes = ""; this.photos = []; this.binoculars = false; this.cameraView = false;
    // Every view's ✕ Close / shutter routes here (Dec 28 clarity fix).
    this.hud?.setCloseHandler?.(id => this.closeView(id));
    this.hud?.setShutterHandler?.(() => this.capturePhoto());
    this.hud?.setCustomizeHandler?.(() => this.openCustomizer());
    this.hud?.setMapHandler?.(() => this.toggleMap());
    this.hud?.setCustomizerHandlers?.({
      onPick: (g, v) => this.applyAppearance({ ...this.appearance, [g]: v }, false),
      onDone: () => this.closeCustomizer(true),
      onCancel: () => this.closeCustomizer(false),
      onRotate: dx => { if (this.player) this.player.heading += dx * 0.01; },
    });
    this.appearance = { ...DEFAULT_APPEARANCE, ...(this.world.appearance || {}) };
    this._seenGear = new Set();
    this.hud?.renderHotbar?.(this.items, this.equipped, id => this.equip(id, true));
    this.hud?.renderInventory?.(this.items, this.equipped, id => this.equip(id, true));
    this.applyAppearance(this.appearance, false);
  }
  equip(id, use = false) {
    if (!this.items.some(i => i.id === id)) return;
    this.equipped = id;
    this.hud?.renderHotbar?.(this.items, this.equipped, x => this.equip(x, true));
    this.hud?.renderInventory?.(this.items, this.equipped, x => this.equip(x, true));
    if (this.gearMeshes) for (const [gid, mesh] of Object.entries(this.gearMeshes))
      mesh.visible = gid === id || gid === "lamp"; // lamp always in hand
    if (use) this.useItem(id);
    this.save();
  }
  // One view at a time; using the same gear again puts it away. This is
  // the exit path a first-timer can find: tap gear again, ✕ Close, or Esc.
  closeView(id) {
    if (id === "binoculars" && this.binoculars) this.toggleBinoculars();
    else if (id === "camera" && this.cameraView) this.toggleCameraView();
    else if (id === "journal") this.hud?.closeJournal?.();
    else if (id === "inventory") this.hud?.closeInventory?.();
    else if (id === "controls") this.hud?.hideControls?.();
    else if (id === "customizer") this.closeCustomizer(false);
    else if (id === "map") this.toggleMap(false);
  }
  closeAllViews(except = null) {
    if (except !== "binoculars" && this.binoculars) this.toggleBinoculars();
    if (except !== "camera" && this.cameraView) this.toggleCameraView();
    if (except !== "journal") this.hud?.closeJournal?.();
    if (except !== "inventory") this.hud?.closeInventory?.();
    if (except !== "customizer" && this.customizing) this.closeCustomizer(false);
    if (except !== "map" && this._mapOpen) this.toggleMap(false);
  }
  // --- Character customizer: live preview, Done/Cancel (Dec 28) ---
  openCustomizer() {
    this.closeAllViews(); this.hud?.hideControls?.();
    this._appearanceBefore = { ...this.appearance };
    this._custHeading = this.player.heading;
    this.customizing = true;
    this.hud?.renderCustomizer?.(APPEARANCE_GROUPS, this.appearance);
  }
  closeCustomizer(done) {
    if (!done && this._appearanceBefore) this.applyAppearance(this._appearanceBefore, false);
    this.customizing = false;
    this.hud?.closeCustomizer?.();
    if (done) this.save();
  }
  applyAppearance(next, save = true) {
    this.appearance = { ...DEFAULT_APPEARANCE, ...next };
    const a = this.appearance, M = this.appearanceMats;
    if (M) {
      const set = (mat, hex, dk = 0.82) => { if (mat) mat.color.set(hex); };
      set(M.skin, a.skin); set(M.hair, a.hair); set(M.hat, a.hat);
      set(M.shirt, a.shirt); set(M.pants, a.pants); set(M.shoes, a.shoes);
      set(M.scarf, a.scarf); set(M.pack, a.pack);
      if (M.shirtDk) M.shirtDk.color.set(a.shirt).multiplyScalar(0.8);
      if (M.packDk) M.packDk.color.set(a.pack).multiplyScalar(0.8);
      if (this.hatGroup) this.hatGroup.visible = a.hatStyle !== "none";
      if (this.hatBrim) this.hatBrim.visible = a.hatStyle === "brim";
      if (this.hatCap) this.hatCap.visible = a.hatStyle === "cap";
      if (this.hairMeshes) for (const [style, mesh] of Object.entries(this.hairMeshes))
        mesh.visible = style === a.hairStyle;
      // Body proportions: same gear/animations, different build.
      const f = a.body === "female", P = this.parts;
      if (P) {
        P.hips.scale.set(f ? 1.14 : 1, 1, 1);
        P.torso.scale.set(f ? 0.9 : 1, 1, f ? 0.94 : 1);
        P.armL.position.x = f ? -0.27 : -0.30; P.armR.position.x = f ? 0.27 : 0.30;
        P.head.scale.setScalar(f ? 0.96 : 1);
        if (this.hairMeshes?.cap) this.hairMeshes.cap.scale.set(0.94, f ? 1.25 : 0.92, 0.98);
      }
    }
    if (save) this.save();
  }
  // --- Field map (Dec 28 playtest: world too big to wander blind) ---
  // Player arrow + discovered landmarks + visited-ground fog. No live
  // animal dots: tracking stays sign/rhythm/binoculars. The dotted
  // line is track sign from spawn to the nearest graze ground.
  showTips() { this.hud?.hideControls?.(); this.hud?.showTips?.(); }
  toggleMap(force) {
    const open = force === undefined ? !this._mapOpen : !!force;
    if (open) this.closeAllViews("map");
    this._mapOpen = open;
    this.hud?.setMapOpen?.(open);
    if (open) this._drawMap();
  }
  _markVisited(force = false) {
    const p = this.player; if (!p) return;
    const cell = 64, half = this.heightfield.size / 2, cx = Math.floor((p.pos.x + half) / cell), cz = Math.floor((p.pos.z + half) / cell);
    let changed = false;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const k = (cx + i) + "," + (cz + j);
      if (!this._visited.has(k)) { this._visited.add(k); changed = true; }
    }
    // Landmark discovery within its radius (or 130 m).
    for (const lm of this._landmarks()) {
      if (!this._discovered.has(lm.id) &&
          Math.hypot(p.pos.x - lm.x, p.pos.z - lm.z) < (lm.radius || 130)) {
        this._discovered.add(lm.id); changed = true;
        if (!force) { this._verbMsg = `Discovered: ${lm.name} — marked on your map (M)`; this._verbMsgT = 4.5; }
      }
    }
    if (changed && this._mapOpen) this._drawMap();
  }
  _landmarks() {
    const out = [], seen = new Set();
    const add = (id, name, x, z, radius) => { if (!seen.has(name)) { seen.add(name); out.push({ id, name, x, z, radius }); } };
    for (const p of this.world.pointsOfInterest || []) add(p.id, p.name, p.x, p.z, p.radius);
    for (const h of this.world.habitats || []) add("hab-" + h.name, h.name, h.x, h.z, 130);
    for (const l of this.world.lakes || []) add(l.id, l.name, l.x, l.z, l.radius);
    if (this.world.cave) add("bone-cave", this.world.cave.name || "The Bone Cave", this.world.cave.x, this.world.cave.z, 90);
    return out;
  }
  _drawMap() {
    if (!this.hud?.renderMap) return;
    const first = (this.world.fauna || [])[0];
    this.hud.renderMap({
      size: this.heightfield.size,
      player: { x: this.player.pos.x, z: this.player.pos.z, heading: this.player.heading },
      spawn: this.spawn,
      landmarks: this._landmarks().filter(l => this._discovered.has(l.id)),
      visited: this._visited, cell: 64,
      trackSign: first?.homeRange?.graze
        ? [[this.spawn.x, this.spawn.z], first.homeRange.graze] : null,
      sample: (x, z) => this.heightfield.biomeAt(x, z),
      herdHint: this._herdHint(),
    });
  }
  _compassWord(dx, dz) {
    const dirs = ["north","northeast","east","southeast","south","southwest","west","northwest"];
    const bearing = Math.atan2(dx, -dz);
    return dirs[Math.round(((bearing * 180 / Math.PI) + 360) % 360 / 45) % 8];
  }
  _nearestHerd() {
    let best = null;
    for (const h of this.herds || []) {
      const d = Math.hypot(h.center.x - this.player.pos.x, h.center.z - this.player.pos.z);
      if (!best || d < best.d) best = { herd: h, d };
    }
    return best;
  }
  _herdHint() {
    const phase = this.clock.phase;
    const when = { dawn:"grazing at first light", morning:"grazing through the morning",
      noon:"drinking at midday", afternoon:"near their nesting scrape",
      dusk:"moving to shaded rest", night:"resting for the night" }[phase] || "grazing";
    return `Triceratops sign: fresh tracks lead northeast from where you started. ` +
      `Right now (${phase}) they are likely ${when}. No dots on this map — follow tracks, listen for low rumbles, glass the tree line.`;
  }
  firstUseHint(id) {
    if (this._seenGear?.has(id)) return;
    this._seenGear?.add(id);
    const hints = {
      binoculars: "Binoculars: drag to look far ahead. The readout names places and distances. Tap Binoculars again to exit.",
      camera: "Camera: drag to aim, tap ● Photo. Photos go into your Journal. Tap Camera again to exit.",
      journal: "Journal: write notes here; your photos and sketches are kept with them, saved on this device.",
      lamp: "Lamp on: light for caves and night. Tap Lamp again to turn it off.",
    };
    if (hints[id]) { this._verbMsg = hints[id]; this._verbMsgT = 6; }
  }
  useItem(id = this.equipped) {
    this.firstUseHint(id);
    if (id === "lamp") this.toggleLamp();
    else if (id === "binoculars") { this.closeAllViews("binoculars"); this.toggleBinoculars(); }
    else if (id === "camera") { this.closeAllViews("camera"); this.toggleCameraView(); }
    else if (id === "journal") {
      const opening = !this.hud?.journalOpen?.();
      if (opening) this.closeAllViews("journal");
      this.hud?.toggleJournal?.(this.notes, this.photos, n => { this.notes = n; this.save(); }, undefined, this._herdHint());
    }
  }
  setCrouch(on) {
    this.player.crouch = !!on;
    this.hud?.setCrouch?.(this.player.crouch);
    this._stateDirty = true;
  }
  setRunToggle(on) {
    this.player.runToggle = !!on;
    if (on && this.player.crouch) this.setCrouch(false); // running stands you up
    this.hud?.setRun?.(this.player.runToggle);
    this._stateDirty = true;
  }
  toggleCameraView() {
    this.cameraView = !this.cameraView;
    this.hud?.setCameraView?.(this.cameraView);
    if (this.gearMeshes?.camera)
      this.gearMeshes.camera.position.y = this.cameraView ? 0.58 : 0.32; // raise to eye
  }
  toggleBinoculars() {
    this.binoculars = !this.binoculars;
    this.camera.fov = this.binoculars ? 21 : 58;
    this.camera.updateProjectionMatrix();
    this.hud?.setBinoculars?.(this.binoculars);
    if (this.gearMeshes?.binoculars)
      this.gearMeshes.binoculars.position.y = this.binoculars ? 0.62 : 0.30; // raise to eyes
  }
  capturePhoto() {
    try {
      this.renderer.render(this.scene, this.camera);
      const src = this.renderer.domElement;
      const cv = document.createElement("canvas");
      cv.width = 320; cv.height = Math.round(320 * src.height / src.width);
      cv.getContext("2d").drawImage(src, 0, 0, cv.width, cv.height);
      let label = `${this.clock.phase} · Day ${this.clock.day} · ${this.heightfield.biomeAt(this.player.pos.x, this.player.pos.z)}`;
      { const n = this._nearestHerd();
        if (n && n.d < 90) label += " · " + n.herd.label; }
      this.photos.unshift({ img: cv.toDataURL("image/jpeg", 0.72), label });
      this.photos = this.photos.slice(0, 12);
      this._verbMsg = "Photo saved to your journal — tap Journal to see it. " + label;
      this._verbMsgT = 3.5;
      this.save();
    } catch { this._verbMsg = "The camera shutter sticks. Try again"; this._verbMsgT = 3; }
  }
  // Nearest named place in the view cone, for binocular scouting readout.
  scoutTarget() {
    const p = this.player, hv = this.camYaw + Math.PI;
    const fx = Math.sin(hv), fz = Math.cos(hv);
    let best = null;
    const places = [...(this.world.pointsOfInterest || []), ...(this.world.habitats || []),
      ...(this.herds || []).map(h => ({ name: h.label, x: h.center.x, z: h.center.z }))];
    for (const pl of places) {
      const dx = pl.x - p.pos.x, dz = pl.z - p.pos.z, d = Math.hypot(dx, dz);
      if (d < 10 || d > 900) continue;
      if ((dx * fx + dz * fz) / d > 0.86 && (!best || d < best.d)) best = { name: pl.name, d: Math.round(d) };
    }
    return best;
  }


  // --- Fauna (Phase 1): Triceratops family group ---
  // Research-based where evidence exists, labelled inference where not
  // (hell-creek/RESEARCH.md). Adults mostly solitary in the record; a
  // small family group with young at center is our inference.
  _buildFauna() {
    // Multiple groups (Dec 28 playtest: one herd in 4 km2 = lost player).
    // Adults are usually found alone in the fossil record, so alongside
    // family groups we place solitary adults. Far groups are hidden
    // (fog/small on screen) to keep draw calls down.
    this.herds = []; this.herd = null;
    const cfgs = this.world.fauna || [];
    cfgs.forEach((cfg, gi) => {
      const home = cfg.homeRange || { graze: [60, 180], drink: [190, 210], rest: [-40, 240], nest: [0, 300] };
      const ages = cfg.herd || ["adult"];
      const sp = SPECIES[cfg.species] || SPECIES.triceratops;
      const members = ages.map((age, i) => {
        const model = cfg.species === "triceratops"
          ? this._triceratopsModel(age, i + gi * 17)
          : this._animalModel(cfg.species, age, i + gi * 17);
        this.scene.add(model.group);
        const baseRing = Math.max(2.2, Math.min(27, sp.len * 1.95));
        const ring = ages.length === 1 ? 0 : baseRing * (age === "adult" ? 1 : age === "juvenile" ? 0.6 : 0.35);
        return { age, ...model, ring, slot: (i / ages.length) * Math.PI * 2,
          pos: new THREE.Vector3(home.graze[0], 0, home.graze[1]), heading: i + gi,
          phase: i * 1.7 + gi * 3.1, grazeT: 2 + i, headDown: 0, speed: 0 };
      });
      this.herds.push({ center: new THREE.Vector3(home.graze[0], 0, home.graze[1]),
        home, members, alarm: 0, behavior: "graze", target: home.graze,
        label: cfg.label || (ages.length === 1 ? `Solitary ${sp.name}` : `${sp.name} group`),
        species: cfg.species, sp, solitary: ages.length === 1 });
    });
    this.herd = this.herds[0] || null;
    this._buildTracks();
  }
  // Track sign: three-toed prints along each group's daily routes and
  // from spawn to the first graze ground. One instanced mesh.
  _buildTracks() {
    const routes = [];
    if (this.world.spawn && this.herds[0])
      routes.push([[this.world.spawn.x, this.world.spawn.z], this.herds[0].home.graze]);
    for (const h of this.herds)
      routes.push([h.home.graze, h.home.drink], [h.home.drink, h.home.nest], [h.home.nest, h.home.rest]);
    const pts = [];
    for (const [[ax, az], [bx, bz]] of routes) {
      if (ax == null || bx == null) continue;
      const d = Math.hypot(bx - ax, bz - az), n = Math.floor(d / 4.2);
      const px = -(bz - az) / (d || 1), pz = (bx - ax) / (d || 1);
      for (let i = 1; i < n; i++) {
        const t = i / n, side = i % 2 ? 0.55 : -0.55;
        // Slight meander so the trail reads as animal, not ruler.
        const wob = Math.sin(t * 9 + ax) * 3;
        pts.push({ x: ax + (bx - ax) * t + px * (side + wob), z: az + (bz - az) * t + pz * (side + wob),
          ry: Math.atan2(bx - ax, bz - az) });
      }
    }
    this._trackPts = pts;
    if (!pts.length) return;
    const geo = new THREE.CircleGeometry(0.42, 9); geo.rotateX(-Math.PI / 2); geo.scale(0.85, 1, 1.25);
    const inst = new THREE.InstancedMesh(geo,
      new THREE.MeshBasicMaterial({ color: 0x2e2416, transparent: true, opacity: 0.5, depthWrite: false }),
      pts.length);
    const dummy = new THREE.Object3D();
    pts.forEach((p, i) => {
      dummy.position.set(p.x, this.heightfield.heightAt(p.x, p.z) + 0.07, p.z);
      dummy.rotation.set(0, p.ry, 0); dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix);
    });
    inst.renderOrder = 1; this.scene.add(inst);
  }

  // ---- Small life + sign (lean, instanced: ~8 draw calls total) ----
  // Dragonflies over water, basking turtles, fish-rise ripples, birds that
  // flush (a predator warning), broken ferns along game trails, and the
  // player's own fading footprints. Placeholder low-poly, no new assets.
  _buildSmallLife() {
    const lakes = this.world.lakes || [];
    const anchors = lakes.map(l => ({ x: l.x, z: l.z, r: l.radius * 0.55 }));
    const wh = (this.world.pointsOfInterest || []).find(p => p.id === "watering-hole");
    if (wh) anchors.push({ x: wh.x, z: wh.z, r: 34 });
    this._sl = { anchors, t: 0, flush: null, flushCd: 0, prints: [], printIdx: 0, lastPrint: null };
    const dummy = new THREE.Object3D(); this._slDummy = dummy;
    const std = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, flatShading: true, ...o });
    // Dragonflies: instanced bodies + wing planes, orbiting water anchors.
    const N = 36;
    this._sl.flies = Array.from({ length: N }, (_, i) => ({
      a: anchors[i % anchors.length], ph: i * 2.399, rad: 4 + (i % 7) * 2.4, h: 0.7 + (i % 5) * 0.35, sp: 0.5 + (i % 4) * 0.17 }));
    const bodyGeo = new THREE.ConeGeometry(0.05, 0.55, 5); bodyGeo.rotateX(Math.PI / 2);
    this._sl.flyBody = new THREE.InstancedMesh(bodyGeo, std(0x2e7f86), N);
    const wingGeo = new THREE.PlaneGeometry(0.85, 0.16); wingGeo.rotateX(-Math.PI / 2);
    this._sl.flyWing = new THREE.InstancedMesh(wingGeo,
      new THREE.MeshBasicMaterial({ color: 0xdff4ff, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }), N);
    // Basking turtles on logs at lake edges (static).
    const bask = [];
    for (const l of lakes) for (let i = 0; i < 3; i++) {
      const ang = i * 2.1 + l.x, x = l.x + Math.cos(ang) * l.radius * 0.82, z = l.z + Math.sin(ang) * l.radius * 0.82;
      bask.push({ x, z, ry: ang }); }
    const logGeo = new THREE.CylinderGeometry(0.32, 0.38, 4.6, 7); logGeo.rotateZ(Math.PI / 2);
    const logs = new THREE.InstancedMesh(logGeo, std(0x6b4e33), bask.length);
    const shellGeo = new THREE.SphereGeometry(0.42, 8, 6); shellGeo.scale(1, 0.45, 1.25);
    const shells = new THREE.InstancedMesh(shellGeo, std(0x5d6b3a), bask.length * 2);
    bask.forEach((b, i) => {
      const y = Math.max(this.heightfield.heightAt(b.x, b.z), this.world.waterLevel ?? 0) + 0.25;
      dummy.position.set(b.x, y, b.z); dummy.rotation.set(0, b.ry, 0.06); dummy.scale.setScalar(1);
      dummy.updateMatrix(); logs.setMatrixAt(i, dummy.matrix);
      for (let k = 0; k < 2; k++) {
        dummy.position.set(b.x + Math.cos(b.ry) * (k ? 1.2 : -0.9), y + 0.42, b.z - Math.sin(b.ry) * (k ? 1.2 : -0.9));
        dummy.rotation.set(0, b.ry + k, 0); dummy.scale.setScalar(k ? 0.7 : 1);
        dummy.updateMatrix(); shells.setMatrixAt(i * 2 + k, dummy.matrix);
      }
    });
    dummy.scale.setScalar(1);
    // Fish-rise ripples: expanding rings near water.
    const ripGeo = new THREE.RingGeometry(0.42, 0.55, 18); ripGeo.rotateX(-Math.PI / 2);
    this._sl.ripples = new THREE.InstancedMesh(ripGeo,
      new THREE.MeshBasicMaterial({ color: 0xeaf7ff, transparent: true, opacity: 0.55, depthWrite: false }), 24);
    this._sl.rip = Array.from({ length: 24 }, () => ({ x: 0, z: 0, age: 99 }));
    this._sl.ripIdx = 0; this._sl.ripT = 0;
    // Flushing birds: one instanced flock that bursts up and resettles.
    const birdGeo = new THREE.ConeGeometry(0.16, 0.62, 5); birdGeo.rotateX(-Math.PI / 2.4);
    this._sl.birds = new THREE.InstancedMesh(birdGeo, std(0x8a6f4d), 22);
    this._sl.birds.visible = false;
    // Broken ferns along game trails: bent, darker fronds = recent sign.
    const pts = (this._trackPts || []).filter((_, i) => i % 13 === 0);
    const fernGeo = new THREE.ConeGeometry(0.85, 1.15, 6); fernGeo.translate(0, 0.5, 0);
    const ferns = new THREE.InstancedMesh(fernGeo, std(0x3f6b2e), Math.max(1, pts.length));
    pts.forEach((p, i) => {
      dummy.position.set(p.x + 0.8, this.heightfield.heightAt(p.x, p.z), p.z + 0.4);
      dummy.rotation.set(0.85, p.ry, 0.3); dummy.scale.set(1, 0.75, 1);
      dummy.updateMatrix(); ferns.setMatrixAt(i, dummy.matrix);
    });
    dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1);
    // Player footprints: fading pool (shrinks away over ~40 s).
    const printGeo = new THREE.CircleGeometry(0.16, 8); printGeo.rotateX(-Math.PI / 2); printGeo.scale(0.8, 1, 1.5);
    this._sl.printMesh = new THREE.InstancedMesh(printGeo,
      new THREE.MeshBasicMaterial({ color: 0x2e2416, transparent: true, opacity: 0.45, depthWrite: false }), 70);
    this._sl.printMesh.renderOrder = 1;
    for (const m of [this._sl.flyBody, this._sl.flyWing, logs, shells, this._sl.ripples, this._sl.birds, ferns, this._sl.printMesh]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; this.scene.add(m);
    }
  }
  _updateSmallLife(dt) {
    const sl = this._sl; if (!sl) return;
    sl.t += dt; const p = this.player.pos, dummy = this._slDummy;
    const day = ["dawn", "morning", "noon", "afternoon"].includes(this.clock.phase);
    // Dragonflies only near the player (perf + they read at close range).
    const nearWater = sl.anchors.some(a => Math.hypot(a.x - p.x, a.z - p.z) < a.r + 130);
    sl.flyBody.visible = sl.flyWing.visible = day && nearWater;
    if (sl.flyBody.visible) sl.flies.forEach((f, i) => {
      const ang = sl.t * f.sp + f.ph;
      const x = f.a.x + Math.cos(ang) * f.rad, z = f.a.z + Math.sin(ang) * f.rad;
      const y = (this.world.waterLevel ?? 0) + f.h + Math.sin(sl.t * 2.3 + f.ph) * 0.22;
      dummy.position.set(x, y, z); dummy.rotation.set(0, -ang, 0); dummy.scale.setScalar(1);
      dummy.updateMatrix(); sl.flyBody.setMatrixAt(i, dummy.matrix);
      dummy.scale.set(1, 1, 0.6 + Math.abs(Math.sin(sl.t * 26 + f.ph)) * 0.7);
      dummy.updateMatrix(); sl.flyWing.setMatrixAt(i, dummy.matrix);
    });
    if (sl.flyBody.visible) { sl.flyBody.instanceMatrix.needsUpdate = true; sl.flyWing.instanceMatrix.needsUpdate = true; }
    dummy.scale.setScalar(1);
    // Fish rising: ripples near the player when close to water.
    sl.ripT -= dt;
    if (day && nearWater && sl.ripT <= 0) {
      sl.ripT = 0.7 + Math.random() * 1.6;
      const a = sl.anchors.reduce((b, c) => Math.hypot(c.x - p.x, c.z - p.z) < Math.hypot(b.x - p.x, b.z - p.z) ? c : b, sl.anchors[0]);
      const r = sl.rip[sl.ripIdx++ % sl.rip.length];
      r.x = a.x + (Math.random() - 0.5) * a.r * 1.5; r.z = a.z + (Math.random() - 0.5) * a.r * 1.5; r.age = 0;
    }
    sl.rip.forEach((r, i) => {
      r.age += dt; const s = r.age > 2.6 ? 0.001 : 0.5 + r.age * 1.5;
      dummy.position.set(r.x, (this.world.waterLevel ?? 0) + 0.06, r.z);
      dummy.rotation.set(0, 0, 0); dummy.scale.set(s, 1, s);
      dummy.updateMatrix(); sl.ripples.setMatrixAt(i, dummy.matrix);
    });
    sl.ripples.instanceMatrix.needsUpdate = true; dummy.scale.setScalar(1);
    // Birds flush: predator near a tree line, or player running close.
    sl.flushCd -= dt;
    if (!sl.flush && day && sl.flushCd <= 0) {
      const pred = (this.herds || []).find(h => h.sp?.predator &&
        Math.hypot(h.center.x - p.x, h.center.z - p.z) < 150);
      const running = this.player.speed > 5.2;
      if (pred || running) {
        const bx = pred ? (pred.center.x + p.x) / 2 : p.x + Math.sin(this.player.heading) * 26;
        const bz = pred ? (pred.center.z + p.z) / 2 : p.z + Math.cos(this.player.heading) * 26;
        sl.flush = { x: bx, z: bz, age: 0, pred: !!pred };
        sl.birds.visible = true;
        if (pred && this._verbMsgT <= 0) {
          this._verbMsg = "Birds burst from the trees — something big is moving nearby";
          this._verbMsgT = 5;
        }
      }
    }
    if (sl.flush) {
      sl.flush.age += dt; const a = sl.flush.age;
      for (let i = 0; i < 22; i++) {
        const ph = i * 2.399, spread = 2 + a * 7;
        dummy.position.set(
          sl.flush.x + Math.cos(ph) * spread + a * 6,
          this.heightfield.heightAt(sl.flush.x, sl.flush.z) + 3 + Math.sin(Math.min(1, a / 1.4) * Math.PI * 0.5) * 13 + Math.sin(sl.t * 9 + ph) * 0.5,
          sl.flush.z + Math.sin(ph) * spread);
        dummy.rotation.set(0, ph + a, Math.sin(sl.t * 14 + ph) * 0.5); dummy.scale.setScalar(1);
        dummy.updateMatrix(); sl.birds.setMatrixAt(i, dummy.matrix);
      }
      sl.birds.instanceMatrix.needsUpdate = true;
      if (a > 4.2) { sl.flush = null; sl.birds.visible = false; sl.flushCd = 45; }
    }
    // Player footprints, fading.
    const speed = this.player.speed || 0;
    if (speed > 0.6 && this.player.grounded && this.player.water === "dry") {
      if (!sl.lastPrint || Math.hypot(p.x - sl.lastPrint.x, p.z - sl.lastPrint.z) > 0.85) {
        sl.lastPrint = { x: p.x, z: p.z };
        sl.prints[sl.printIdx++ % 70] = { x: p.x, z: p.z, ry: this.player.heading, age: 0 };
      }
    }
    for (let i = 0; i < 70; i++) {
      const pr = sl.prints[i];
      if (!pr) { dummy.scale.setScalar(0.001); dummy.position.set(0, -50, 0); }
      else {
        pr.age += dt; const s = Math.max(0.001, 1 - pr.age / 42);
        dummy.position.set(pr.x, this.heightfield.heightAt(pr.x, pr.z) + 0.05, pr.z);
        dummy.rotation.set(0, pr.ry, 0); dummy.scale.set(s, 1, s);
      }
      dummy.updateMatrix(); sl.printMesh.setMatrixAt(i, dummy.matrix);
    }
    sl.printMesh.instanceMatrix.needsUpdate = true; dummy.scale.setScalar(1);
  }
  // Parametric low-poly animal: body plan + signature feature.
  // Front is local -Z (same convention as Triceratops model).
  _animalModel(speciesId, age, seed) {
    const sp = SPECIES[speciesId], sc = (AGE_SCALE[age] || 1);
    const L = sp.len * sc, H = sp.h * sc;
    const g = new THREE.Group();
    const M = (c, r = 0.95) => new THREE.MeshStandardMaterial({ color: c, roughness: r, flatShading: true });
    const hide = M(sp.color), dark = M(new THREE.Color(sp.color).multiplyScalar(0.72).getHex()),
      accent = M(sp.accent), bone = M(0xd8cdb4, 0.6);
    const add = (parent, geo, mat, x, y, z, sx=1, sy=1, sz=1) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z);
      m.scale.set(sx, sy, sz); m.castShadow = true; parent.add(m); return m;
    };
    const body = new THREE.Group(); body.position.y = H * 0.72; g.add(body);
    const biped = ["biped","theropod","bird","mammal"].includes(sp.plan);
    const tilt = biped ? -0.5 : 0;
    const torso = add(body, new THREE.SphereGeometry(L * 0.20, 12, 9), hide, 0, 0, L * 0.05, 0.82, 0.9, 1.7);
    torso.rotation.x = tilt * 0.4;
    add(body, new THREE.SphereGeometry(L * 0.16, 10, 8), dark, 0, -H * 0.16, L * 0.10, 0.8, 0.75, 1.5); // belly
    // Tail: 2 tapering segments (club/sickle/fish fin variants)
    const tail = new THREE.Group(); tail.position.set(0, H * 0.08, L * 0.36); body.add(tail);
    let tp = tail;
    for (let i = 0; i < 2; i++) {
      const seg = new THREE.Group(); seg.position.z = i ? L * 0.22 : 0; tp.add(seg);
      const m = add(seg, new THREE.CylinderGeometry(L * (0.055 - i * 0.02), L * (0.035 - i * 0.014), L * 0.26, 7),
        hide, 0, -L * 0.02 * i, L * 0.13);
      m.rotation.x = Math.PI / 2.1; tp = seg;
    }
    if (sp.feature === "armor-club")
      add(tp, new THREE.SphereGeometry(L * 0.085, 9, 7), dark, 0, 0, L * 0.30, 1.15, 0.85, 1.3);
    if (sp.feature === "snout-fish")
      add(tp, new THREE.ConeGeometry(L * 0.11, L * 0.22, 6), accent, 0, 0, L * 0.34).rotation.x = Math.PI / 2;
    // Legs
    const legs = [];
    const legAt = (lx, lz, thick) => {
      const hip = new THREE.Group(); hip.position.set(lx, H * 0.62, lz); g.add(hip);
      add(hip, new THREE.CylinderGeometry(thick, thick * 0.72, H * 0.42, 7), hide, 0, -H * 0.20, 0);
      const knee = new THREE.Group(); knee.position.y = -H * 0.40; hip.add(knee);
      add(knee, new THREE.CylinderGeometry(thick * 0.66, thick * 0.5, H * 0.34, 7), dark, 0, -H * 0.16, 0);
      add(knee, new THREE.BoxGeometry(thick * 1.5, H * 0.07, L * 0.09), dark, 0, -H * 0.34, -L * 0.025);
      legs.push({ hip, knee });
    };
    if (sp.plan === "quad" || sp.plan === "turtle" || sp.plan === "croc") {
      const w = L * (sp.plan === "croc" ? 0.16 : 0.13), th = Math.max(0.05, L * 0.045);
      legAt(-w, -L * 0.24, th); legAt(w, -L * 0.24, th); legAt(-w, L * 0.26, th * 1.15); legAt(w, L * 0.26, th * 1.15);
    } else if (sp.plan !== "fish") {
      const th = Math.max(0.04, L * 0.05);
      legAt(-L * 0.09, L * 0.08, th); legAt(L * 0.09, L * 0.08, th);
    }
    // Arms / wings
    let wings = null;
    if (sp.plan === "theropod" || sp.feature === "crest-beak") {
      for (const sx of [-1, 1]) {
        const arm = add(body, new THREE.CylinderGeometry(L * 0.022, L * 0.016, L * (sp.feature === "rex" ? 0.10 : 0.20), 6),
          hide, sx * L * 0.15, -H * 0.10, -L * 0.26);
        arm.rotation.x = -0.7; arm.rotation.z = sx * 0.25;
      }
    }
    if (sp.feature === "wings" || sp.feature === "wings-small") {
      wings = [];
      const span = sp.feature === "wings" ? L * 1.05 : L * 0.85;
      for (const sx of [-1, 1]) {
        const w = new THREE.Group(); w.position.set(sx * L * 0.10, H * 0.18, -L * 0.05); body.add(w);
        const mem = add(w, new THREE.BoxGeometry(span, 0.035, L * 0.34), accent, sx * span / 2, 0, L * 0.05);
        mem.castShadow = true; wings.push(w);
      }
    }
    // Neck + head by feature
    const neckLen = { ostrich: 0.42, duckbill: 0.30, rex: 0.16, raptor: 0.24, wings: 0.38 }[sp.feature] || 0.20;
    const neck = new THREE.Group();
    neck.position.set(0, H * (biped ? 0.30 : 0.16), -L * 0.30); body.add(neck);
    const neckMesh = add(neck, new THREE.CylinderGeometry(L * 0.055, L * 0.085, L * neckLen, 8),
      hide, 0, L * neckLen * 0.32, -L * neckLen * 0.30);
    neckMesh.rotation.x = 0.75;
    const head = new THREE.Group();
    head.position.set(0, L * neckLen * 0.62, -L * neckLen * 0.62); neck.add(head);
    const hs = Math.max(0.09, L * (sp.feature === "rex" ? 0.13 : 0.085));
    add(head, new THREE.SphereGeometry(hs, 10, 8), hide, 0, 0, 0, 0.82, 0.9, 1.35);
    for (const sx of [-1, 1]) add(head, new THREE.SphereGeometry(hs * 0.16, 6, 5), M(0x1c1712, 0.4), sx * hs * 0.62, hs * 0.28, -hs * 0.7);
    const F = sp.feature;
    if (F === "duckbill") add(head, new THREE.BoxGeometry(hs * 1.7, hs * 0.42, hs * 1.9), accent, 0, -hs * 0.28, -hs * 1.55);
    else if (F === "dome") { add(head, new THREE.SphereGeometry(hs * 0.95, 10, 8), bone, 0, hs * 0.72, hs * 0.1, 0.9, 0.95, 1.0);
      add(head, new THREE.ConeGeometry(hs * 0.4, hs * 1.1, 7), bone, 0, -hs * 0.2, -hs * 1.25).rotation.x = -Math.PI / 2.2; }
    else if (F === "frill" || F === "frill-long" || F === "frill-small") {
      const fr = add(head, new THREE.CylinderGeometry(hs * (F === "frill-long" ? 2.5 : F === "frill" ? 2.1 : 1.3), hs * 2.2, hs * 0.22, 14),
        accent, 0, hs * 0.55, hs * 0.95); fr.rotation.x = Math.PI / 2 - 0.3;
      if (F !== "frill-small") for (const sx of [-1, 1]) {
        const horn = add(head, new THREE.ConeGeometry(hs * 0.20, hs * 1.7, 7), bone, sx * hs * 0.55, hs * 0.75, -hs * 0.8);
        horn.rotation.x = -1.1;
      }
      add(head, new THREE.ConeGeometry(hs * 0.42, hs * 1.0, 7), bone, 0, -hs * 0.25, -hs * 1.3).rotation.x = -Math.PI / 2.2;
    }
    else if (F === "armor-club") {
      for (let i = 0; i < 7; i++) for (const sx of [-0.55, 0, 0.55])
        add(body, new THREE.ConeGeometry(L * 0.045, L * 0.07, 6), accent,
          sx * L * 0.16, H * 0.34 - Math.abs(sx) * H * 0.12, -L * 0.30 + i * L * 0.11);
      add(head, new THREE.BoxGeometry(hs * 1.5, hs * 0.6, hs * 1.2), dark, 0, -hs * 0.3, -hs * 1.0);
    }
    else if (F === "rex" || F === "raptor") {
      add(head, new THREE.BoxGeometry(hs * 1.25, hs * 0.85, hs * 2.3), hide, 0, -hs * 0.18, -hs * 1.45);
      add(head, new THREE.BoxGeometry(hs * 1.05, hs * 0.38, hs * 2.0), dark, 0, -hs * 0.78, -hs * 1.35);
      for (let i = 0; i < 5; i++) add(head, new THREE.ConeGeometry(hs * 0.10, hs * 0.42, 5), bone,
        (i % 2 ? 1 : -1) * hs * 0.42, -hs * 0.62, -hs * (0.8 + i * 0.42)).rotation.x = Math.PI;
      if (F === "raptor") add(body, new THREE.BoxGeometry(L * 0.30, L * 0.05, L * 0.55), accent, 0, H * 0.30, L * 0.02); // feathered back
    }
    else if (F === "ostrich" || F === "crest-beak" || F === "wings" || F === "wings-small" || F === "beak") {
      const beak = add(head, new THREE.ConeGeometry(hs * 0.42, hs * (F === "wings" ? 3.4 : 1.5), 7),
        F === "crest-beak" ? accent : bone, 0, -hs * 0.12, -hs * (F === "wings" ? 2.2 : 1.15));
      beak.rotation.x = -Math.PI / 2.05;
      if (F === "crest-beak") add(head, new THREE.ConeGeometry(hs * 0.55, hs * 1.5, 8), accent, 0, hs * 0.95, hs * 0.25);
    }
    else if (F === "snout" || F === "snout-fish")
      add(head, new THREE.BoxGeometry(hs * 1.35, hs * 0.5, hs * 3.0), hide, 0, -hs * 0.15, -hs * 1.9);
    else if (F === "shell")
      add(body, new THREE.SphereGeometry(L * 0.30, 12, 8), accent, 0, H * 0.22, L * 0.04, 0.95, 0.62, 1.25);
    else if (F === "ears") for (const sx of [-1, 1])
      add(head, new THREE.ConeGeometry(hs * 0.4, hs * 0.9, 6), accent, sx * hs * 0.55, hs * 0.85, 0);
    if (sp.plan === "croc") for (let i = 0; i < 6; i++)
      add(body, new THREE.BoxGeometry(L * 0.20, L * 0.035, L * 0.07), dark, 0, H * 0.30, -L * 0.25 + i * L * 0.13);
    return { group: g, body, neck, head, tail, legs, wings, scale: sc };
  }
  _triceratopsModel(age, seed) {
    const scale = age === "adult" ? 1 : age === "juvenile" ? 0.55 : 0.28;
    const g = new THREE.Group();
    const M = (c, r = 0.95) => new THREE.MeshStandardMaterial({ color: c, roughness: r, flatShading: true });
    const hide = M(age === "baby" ? 0x8a7a5c : 0x77694f), hideDk = M(0x5f5340),
      belly = M(0x9a8a6c), hornMat = M(0xd8cdb4, 0.6), frillMat = M(0x86754f);
    const add = (parent, geo, mat, x, y, z, sx=1, sy=1, sz=1) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z);
      m.scale.set(sx, sy, sz); m.castShadow = true; parent.add(m); return m;
    };
    // Body: barrel torso, shoulder hump, hips. Front is local -Z.
    const body = new THREE.Group(); body.position.y = 1.72; g.add(body);
    add(body, new THREE.SphereGeometry(1.55, 14, 11), hide, 0, 0, 0.25, 0.92, 0.88, 1.55);
    add(body, new THREE.SphereGeometry(1.25, 12, 10), hide, 0, 0.22, -1.15, 0.95, 0.9, 1.0); // shoulders
    add(body, new THREE.SphereGeometry(1.3, 12, 10), belly, 0, -0.55, 0.3, 0.85, 0.7, 1.4);
    // Tail: tapering segments, sways.
    const tail = new THREE.Group(); tail.position.set(0, 0.25, 2.35); body.add(tail);
    let tp = tail;
    for (let i = 0; i < 3; i++) {
      const seg = new THREE.Group(); seg.position.z = i ? 0.85 : 0; tp.add(seg);
      const m = add(seg, new THREE.CylinderGeometry(0.42 - i * 0.13, 0.30 - i * 0.11, 0.95, 9), hideDk, 0, -0.08 * i, 0.45);
      m.rotation.x = Math.PI / 2.15; tp = seg;
    }
    // Pillar legs, upright under body (trackway evidence), hoof toes.
    const legs = [];
    for (const [lx, lz] of [[-0.78, -1.35], [0.78, -1.35], [-0.85, 1.45], [0.85, 1.45]]) {
      const hip = new THREE.Group(); hip.position.set(lx, 1.55, lz); g.add(hip);
      add(hip, new THREE.CylinderGeometry(0.34, 0.26, 1.05, 9), hide, 0, -0.5, 0);
      const knee = new THREE.Group(); knee.position.y = -1.0; hip.add(knee);
      add(knee, new THREE.CylinderGeometry(0.24, 0.20, 0.62, 9), hideDk, 0, -0.28, 0);
      add(knee, new THREE.CylinderGeometry(0.27, 0.30, 0.18, 9), hideDk, 0, -0.58, -0.03);
      for (let t = -1; t <= 1; t++)
        add(knee, new THREE.BoxGeometry(0.13, 0.10, 0.20), hornMat, t * 0.16, -0.64, -0.22);
      legs.push({ hip, knee });
    }
    // Head: skull, beak, solid frill with epoccipitals, horns by age.
    const neck = new THREE.Group(); neck.position.set(0, 1.95, -2.15); g.add(neck);
    const head = new THREE.Group(); neck.add(head);
    add(head, new THREE.SphereGeometry(0.62, 12, 10), hide, 0, 0, -0.25, 0.82, 0.9, 1.25);
    const beak = add(head, new THREE.ConeGeometry(0.30, 0.72, 8), hornMat, 0, -0.28, -1.05);
    beak.rotation.x = -Math.PI / 1.85;
    add(head, new THREE.BoxGeometry(0.52, 0.30, 0.7), hideDk, 0, -0.48, -0.55); // jaw
    for (const sx of [-1, 1]) {
      add(head, new THREE.SphereGeometry(0.075, 8, 6), M(0x1c1712, 0.4), sx * 0.42, 0.18, -0.62); // eye
      add(head, new THREE.ConeGeometry(0.13, 0.34, 7), hideDk, sx * 0.55, -0.22, -0.28).rotation.z = sx * 1.9; // cheek horn
    }
    const frillScale = age === "adult" ? 1 : age === "juvenile" ? 0.78 : 0.6;
    const frill = new THREE.Group(); frill.position.set(0, 0.42, 0.42); frill.rotation.x = -0.32; head.add(frill);
    add(frill, new THREE.CylinderGeometry(1.18 * frillScale, 1.28 * frillScale, 0.14, 18), frillMat, 0, 0, 0, 1, 1, 1)
      .rotation.x = Math.PI / 2;
    for (let i = 0; i < 11; i++) { // epoccipitals: spiky young, blunt adult
      const a = (i / 10 - 0.5) * Math.PI * 1.25;
      const spike = age !== "adult";
      const e = add(frill, new THREE.ConeGeometry(spike ? 0.09 : 0.13, spike ? 0.30 : 0.16, 6), hideDk,
        Math.sin(a) * 1.22 * frillScale, Math.cos(a) * 1.22 * frillScale, 0);
      e.rotation.z = -a;
    }
    const nose = add(head, new THREE.ConeGeometry(0.13, age === "baby" ? 0.22 : 0.5, 8), hornMat, 0, 0.28, -0.92);
    nose.rotation.x = -0.5;
    for (const sx of [-1, 1]) { // brow horns: forward adult, backward juvenile, stub baby
      const len = age === "adult" ? 1.05 : age === "juvenile" ? 0.55 : 0.2;
      const horn = add(head, new THREE.ConeGeometry(0.11, len, 8), hornMat, sx * 0.34, 0.52, -0.55);
      horn.rotation.x = age === "adult" ? -1.15 : age === "juvenile" ? 0.75 : -0.4;
      horn.rotation.z = sx * -0.12;
    }
    g.scale.setScalar(scale);
    return { group: g, body, neck, head, tail, legs, scale };
  }
  _updateFauna(dt) {
    if (!this.herds?.length) return;
    for (const herd of this.herds) this._updateHerd(herd, dt);
    const n = this._nearestHerd(); this.herd = n?.herd || this.herds[0];
    // Distant-call sign: a low rumble direction hint, not a radar dot.
    this._callT = (this._callT ?? 20) - dt;
    if (this._callT <= 0) {
      this._callT = 50;
      if (n && n.d > 130 && n.d < 520 && this._verbMsgT <= 0) {
        const dir = this._compassWord(n.herd.center.x - this.player.pos.x, n.herd.center.z - this.player.pos.z);
        this._verbMsg = `A low call carries from the ${dir} — ${n.herd.sp?.name || "an animal"}, somewhere that way`;
        this._verbMsgT = 5;
      }
    }
  }
  _updateHerd(herd, dt) {
    const phase = this.clock.phase;
    const sp = herd.sp || {};
    const plan = (sp.nocturnal && herd.species === "alphadon")
      ? { dawn:["rest","rest"], morning:["rest","rest"], noon:["rest","rest"], afternoon:["rest","rest"], dusk:["forage","graze"], night:["forage","drink"] }[phase]
      : sp.predator
      ? { dawn:["patrol","graze"], morning:["rest","rest"], noon:["rest","rest"], afternoon:["patrol","drink"], dusk:["patrol","nest"], night:["patrol","graze"] }[phase]
      : sp.soar
      ? { dawn:["forage","graze"], morning:["soar","graze"], noon:["soar","drink"], afternoon:["soar","nest"], dusk:["roost","rest"], night:["roost","rest"] }[phase]
      : sp.flock
      ? { dawn:["soar","graze"], morning:["forage","drink"], noon:["rest","rest"], afternoon:["forage","nest"], dusk:["soar","rest"], night:["roost","rest"] }[phase]
      : sp.aquatic
      ? { dawn:["drink","drink"], morning:["bask","graze"], noon:["bask","graze"], afternoon:["drink","drink"], dusk:["drink","nest"], night:["rest","rest"] }[phase]
      : { dawn: ["graze","graze"], morning: ["graze","graze"], noon: ["drink","drink"],
          afternoon: ["graze","nest"], dusk: ["move-to","rest"], night: ["rest","rest"] }[phase] || ["graze","graze"];
    herd.behavior = plan[0];
    const target = herd.home[plan[1]] || herd.home.graze;
    const p = this.player;
    const playerDist = Math.hypot(p.pos.x - herd.center.x, p.pos.z - herd.center.z);
    herd.playerDist = playerDist;
    const phaseNow = this.clock.phase;
    const nightHidden = herd.species === "alphadon" && !["dusk","night","dawn"].includes(phaseNow);
    const visible = playerDist < 340 && !nightHidden;
    for (const m of herd.members) if (m.group.visible !== visible) m.group.visible = visible;
    const shadow = playerDist < 170;
    if (herd._shadow !== shadow) { herd._shadow = shadow;
      for (const m of herd.members) m.group.traverse(o => { if (o.isMesh) o.castShadow = shadow; }); }
    const alarmR = sp.alarm || 20;
    const threat = playerDist < alarmR || (playerDist < alarmR * 1.7 && Math.abs(p.speed) > 6);
    herd.alarm = THREE.MathUtils.clamp(herd.alarm + (threat ? dt * 1.8 : -dt * 0.3), 0, 1);
    // Group center ambles toward the rhythm place; rests at night.
    const dx = target[0] - herd.center.x, dz = target[1] - herd.center.z;
    const dist = Math.hypot(dx, dz);
    if (sp.flee && herd.alarm > 0.35 && playerDist < alarmR * 1.6) {
      // Skittish species bolt away from the player, then settle.
      const away = (sp.speed || 2) * 1.5 * dt, d = Math.max(1, playerDist);
      herd.center.x += (herd.center.x - p.pos.x) / d * away;
      herd.center.z += (herd.center.z - p.pos.z) / d * away;
    } else if (sp.predator && herd.alarm > 0.5 && playerDist > 14 && playerDist < 60) {
      // Predator investigates slowly. No attack, no death: close
      // contact is a knockdown shove (collision below).
      const d = Math.max(1, playerDist), step = Math.min(1.1, (sp.speed || 1.5) * 0.55) * dt;
      herd.center.x += (p.pos.x - herd.center.x) / d * step;
      herd.center.z += (p.pos.z - herd.center.z) / d * step;
    } else if (dist > 6 && herd.alarm < 0.4) {
      const step = Math.min(sp.speed || 1.25, dist * 0.05 + 0.25) * dt;
      herd.center.x += dx / dist * step; herd.center.z += dz / dist * step;
    }
    // Soaring/flocking: center circles a thermal/canopy point.
    if ((sp.soar || sp.flock) && (herd.behavior === "soar")) {
      const tNow = performance.now() / 1000, R = sp.soar ? 130 : 55;
      herd.center.x = target[0] + Math.sin(tNow * 0.045 + herd.members.length) * R;
      herd.center.z = target[1] + Math.cos(tNow * 0.045 + herd.members.length) * R;
    }
    const t = performance.now() / 1000;
    for (const m of herd.members) {
      // Slot around center: adults outer ring, young protected center.
      // Alarm: adults face outward toward the player, ring tightens.
      let slotAngle = m.slot + Math.sin(t * 0.05 + m.phase) * 0.35;
      let ringR = m.ring * (herd.alarm > 0.4 && m.age === "adult" ? 0.82 : 1);
      let tx = herd.center.x + Math.sin(slotAngle) * ringR;
      let tz = herd.center.z + Math.cos(slotAngle) * ringR;
      if (herd.behavior === "graze" && herd.alarm < 0.4) { // slow individual wander
        tx += Math.sin(t * 0.11 + m.phase * 3) * 3.2;
        tz += Math.cos(t * 0.09 + m.phase * 2) * 3.2;
      }
      const mx = tx - m.pos.x, mz = tz - m.pos.z, md = Math.hypot(mx, mz);
      const maxSp = ((sp.speed || 1.4) * (m.age === "adult" ? 1 : 1.25)) * (herd.alarm > 0.4 ? 1.6 : 1);
      const msp = md > 0.4 ? Math.min(maxSp, md * 0.55) : 0;
      if (md > 0.4) {
        m.pos.x += mx / md * msp * dt; m.pos.z += mz / md * msp * dt;
        const desired = Math.atan2(-mx, -mz); // model front is -Z
        m.heading = angleLerp(m.heading, desired, Math.min(1, dt * 1.6));
      }
      m.speed = lerp(m.speed, msp, Math.min(1, dt * 3));
      // Alarm facing: adults turn horns toward the player.
      if (herd.alarm > 0.4 && m.age === "adult") {
        const face = Math.atan2(-(p.pos.x - m.pos.x), -(p.pos.z - m.pos.z));
        m.heading = angleLerp(m.heading, face, Math.min(1, dt * 2.2));
      }
      const gy = this.heightfield.heightAt(m.pos.x, m.pos.z);
      let alt = 0;
      if (sp.soar && herd.behavior === "soar") alt = 52 + Math.sin(t * 0.3 + m.phase) * 7;
      else if (sp.flock && herd.behavior === "soar") alt = 17 + Math.sin(t * 0.8 + m.phase) * 2.5;
      else if (sp.flock && herd.behavior === "roost") alt = 9;
      else if (herd.species === "gar") alt = Math.max(0, Math.sin(t * 1.4 + m.phase * 3)) ** 3 * 1.1 - 0.35;
      else if (herd.species === "borealosuchus" && herd.behavior === "drink") alt = -0.32;
      m.group.position.set(m.pos.x, gy + alt, m.pos.z);
      if (m.wings) { const flap = alt > 3 ? Math.sin(t * (sp.soar ? 1.1 : 7) + m.phase) * (sp.soar ? 0.10 : 0.65)
        : 1.15; // folded on ground
        m.wings[0].rotation.z = flap; m.wings[1].rotation.z = -flap; }
      m.group.rotation.y = m.heading;
      // Animation: diagonal-pair leg swing, graze head-down, tail sway.
      m.phase += dt * (1.1 + m.speed * 1.15);
      const amp = Math.min(0.42, m.speed * 0.30);
      m.legs.forEach((leg, li) => {
        const ph = m.phase + (li === 0 || li === 3 ? 0 : Math.PI);
        leg.hip.rotation.x = Math.sin(ph) * amp;
        leg.knee.rotation.x = Math.max(0, -Math.cos(ph)) * amp * 0.7;
      });
      m.grazeT -= dt;
      if (m.grazeT < 0) m.grazeT = 3 + (Math.sin(m.phase * 7.3) * 0.5 + 0.5) * 5;
      const wantDown = !sp.predator && !sp.soar && !sp.flock &&
        (herd.behavior === "graze" || herd.behavior === "drink" || herd.behavior === "forage" || herd.behavior === "bask") &&
        herd.alarm < 0.4 && m.speed < 0.5 && m.grazeT > 1.2 ? 1 : 0;
      m.headDown = lerp(m.headDown, wantDown, Math.min(1, dt * 1.8));
      m.neck.rotation.x = m.headDown * 0.62 - herd.alarm * 0.12;
      m.head.rotation.y = Math.sin(t * 0.4 + m.phase) * 0.14 * (1 - m.headDown);
      m.tail.rotation.y = Math.sin(t * 1.3 + m.phase * 2) * 0.28;
      m.body.position.y = 1.72 + Math.sin(t * 1.1 + m.phase) * 0.02; // breathing
      // Collision: solid animal, slide player around; too close = shove.
      const pd = Math.hypot(p.pos.x - m.pos.x, p.pos.z - m.pos.z);
      const rr = Math.max(0.7, (sp.len || 8) * 0.30) * m.scale + 0.55;
      if (pd < rr && pd > 0.01) {
        p.pos.x = m.pos.x + (p.pos.x - m.pos.x) / pd * rr;
        p.pos.z = m.pos.z + (p.pos.z - m.pos.z) / pd * rr;
        if (m.age === "adult" && herd.alarm > 0.6 && this._shoveT !== Math.floor(t / 4)) {
          this._shoveT = Math.floor(t / 4);
          this._verbMsg = sp.predator
            ? `The ${sp.name} lunges and knocks you flat — you scramble up, shaken, journal intact. Give it room`
            : `The ${sp.name} shoves you back — give them room`;
          this._verbMsgT = 3.5;
          this.audio?.thump?.(0.9);
        }
      }
    }
    herd.playerDist = playerDist;
  }

  _buildCave() {
    // One cave in a rock mound (Dec 28 build-out). No lock, no gate:
    // anyone can walk in; the interior is truly dark until the player's
    // lamp is switched on (see caveDark dimming in _updateSky).
    const cave = this.world.cave;
    this.cave = cave || null;
    if (!cave) return;
    const { x: cx, z: cz, floorY } = cave;
    const R = cave.chamberRadius ?? 17;
    const g = new THREE.Group();
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x7d6a55, roughness: 1, flatShading: true });
    const rockDk = new THREE.MeshStandardMaterial({ color: 0x5d4f3f, roughness: 1, flatShading: true });
    const innerMat = new THREE.MeshStandardMaterial({ color: 0x4a3f33, roughness: 1, flatShading: true, side: THREE.BackSide });
    const add = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, ry = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.rotation.y = ry;
      m.castShadow = true; m.receiveShadow = true; g.add(m); return m;
    };
    // Exterior mound: clustered boulders forming a dome ~52 m wide, with a
    // gap on the south side for the entrance. One InstancedMesh.
    const moundR = R + 9;
    const boulders = [];
    for (let i = 0; i < 46; i++) {
      const a = hash2(i, 301) * Math.PI * 2;
      const rr = moundR * (0.55 + hash2(i, 302) * 0.5);
      const bx = cx + Math.sin(a) * rr, bz = cz + Math.cos(a) * rr;
      if (bz > cz + R - 2 && Math.abs(bx - cx) < 7.5) continue; // entrance gap (south, +z)
      const s = 4.5 + hash2(i, 303) * 6.5;
      const domeY = Math.max(0, 1 - (rr / (moundR * 1.15)) ** 2) * 13;
      boulders.push({ x: bx, y: floorY + domeY * 0.55 + s * 0.28, z: bz,
        sx: s, sy: s * (0.72 + hash2(i, 304) * 0.5), sz: s, ry: hash2(i, 305) * 3, dk: i % 3 === 0 });
    }
    for (let i = 0; i < 10; i++) { // cap boulders over the chamber roof
      const a = hash2(i, 311) * Math.PI * 2, rr = hash2(i, 312) * R * 0.75;
      const s = 5 + hash2(i, 313) * 5;
      boulders.push({ x: cx + Math.sin(a) * rr, y: floorY + 11.5 + hash2(i, 314) * 2.5,
        z: cz + Math.cos(a) * rr, sx: s, sy: s * 0.7, sz: s, ry: hash2(i, 315) * 3, dk: false });
    }
    for (let i = 0; i < 9; i++) { // entrance rubble
      const s = 0.5 + hash2(i, 351) * 1.1;
      boulders.push({ x: cx + (hash2(i, 352) - 0.5) * 15, y: floorY + s * 0.4,
        z: (cave.entranceZ ?? cz + R + 6) + 3 + hash2(i, 353) * 9, sx: s, sy: s * 0.75, sz: s, ry: i, dk: true });
    }
    {
      const inst = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0),
        new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }), boulders.length);
      const dummy = new THREE.Object3D(), col = new THREE.Color();
      boulders.forEach((b, i) => {
        dummy.position.set(b.x, b.y, b.z); dummy.rotation.set(0, b.ry, 0);
        dummy.scale.set(b.sx, b.sy, b.sz); dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        inst.setColorAt(i, col.set(b.dk ? 0x5d4f3f : 0x7d6a55));
      });
      inst.castShadow = inst.receiveShadow = true; g.add(inst);
    }
    // Entrance arch: two jamb boulders + lintel over the tunnel mouth.
    const ez = cave.entranceZ ?? cz + R + 6;
    add(new THREE.DodecahedronGeometry(1, 0), rockDk, cx - 3.6, floorY + 2.2, ez, 3.4, 4.6, 3.6, 0.4);
    add(new THREE.DodecahedronGeometry(1, 0), rockDk, cx + 3.6, floorY + 2.2, ez, 3.4, 4.6, 3.6, 1.1);
    add(new THREE.DodecahedronGeometry(1, 0), rockMat, cx, floorY + 6.4, ez, 5.6, 2.6, 3.8, 0.2);
    // Tunnel: walls + roof slab from entrance to chamber (width ~5 m).
    const tunLen = (ez + 2) - (cz + R * 0.55);
    const tunMidZ = cz + R * 0.55 + tunLen / 2;
    const wallGeo = new THREE.BoxGeometry(1.6, 5.6, tunLen);
    add(wallGeo, innerMat, cx - 3.1, floorY + 2.8, tunMidZ);
    add(wallGeo, innerMat, cx + 3.1, floorY + 2.8, tunMidZ);
    add(new THREE.BoxGeometry(7.8, 1.6, tunLen), innerMat, cx, floorY + 6.2, tunMidZ);
    // Chamber: cylinder wall with a south gap for the tunnel + domed roof.
    const gap = 0.34; // radians either side of due south (+z, theta 0)
    const wall = new THREE.Mesh(
      new THREE.CylinderGeometry(R, R * 1.04, 9, 26, 1, true, gap, Math.PI * 2 - gap * 2), innerMat);
    wall.position.set(cx, floorY + 4.5, cz); wall.receiveShadow = true; g.add(wall);
    const roof = new THREE.Mesh(
      new THREE.SphereGeometry(R * 1.02, 26, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), innerMat);
    roof.position.set(cx, floorY + 6.2, cz); roof.scale.y = 0.62; g.add(roof);
    // Stalactites (hanging) + stalagmites (rising), instanced cones.
    const dummy = new THREE.Object3D();
    const spikes = (count, hanging) => {
      const geo = new THREE.ConeGeometry(0.55, 3.2, 7);
      if (hanging) geo.rotateX(Math.PI);
      const m = new THREE.InstancedMesh(geo,
        new THREE.MeshStandardMaterial({ color: 0x8a7a63, roughness: 1, flatShading: true }), count);
      for (let i = 0; i < count; i++) {
        const a = hash2(i, hanging ? 321 : 331) * Math.PI * 2;
        const rr = 3 + hash2(i, hanging ? 322 : 332) * (R - 5.5);
        const px = cx + Math.sin(a) * rr, pz = cz + Math.cos(a) * rr;
        const s = 0.5 + hash2(i, hanging ? 323 : 333) * 1.15;
        dummy.position.set(px, hanging ? floorY + 10.6 - (rr / R) * 2.6 : floorY + 1.2 * s, pz);
        dummy.rotation.set(0, hash2(i, 324) * 3, 0);
        dummy.scale.set(s, s * (0.8 + hash2(i, 325) * 0.9), s);
        dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
      }
      m.castShadow = true; m.receiveShadow = true; g.add(m);
    };
    spikes(42, true); spikes(34, false);
    // Fossil bed: half-buried ribcage arcs + skull + limb bones, NW chamber.
    const boneMat = new THREE.MeshStandardMaterial({ color: 0xd8cdb4, roughness: 0.9, flatShading: true });
    const fx = cx - 7.5, fz = cz - 6.5;
    this.fossilPos = { x: fx, z: fz };
    for (let i = 0; i < 7; i++) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(1.9 - Math.abs(i - 3) * 0.22, 0.11, 6, 14, Math.PI * 0.95), boneMat);
      rib.position.set(fx + (i - 3) * 0.85, floorY + 0.15, fz);
      rib.rotation.set(0, Math.PI / 2, 0.12); rib.castShadow = true; g.add(rib);
    }
    const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 6.4, 7), boneMat);
    spine.position.set(fx, floorY + 1.55, fz); spine.rotation.z = Math.PI / 2; spine.castShadow = true; g.add(spine);
    const skull = new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0), boneMat);
    skull.position.set(fx + 4.3, floorY + 0.55, fz + 0.6); skull.scale.set(1.5, 0.85, 0.95);
    skull.rotation.y = 0.6; skull.castShadow = true; g.add(skull);
    for (let i = 0; i < 5; i++) {
      const bone = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 2.4, 6), boneMat);
      bone.position.set(fx - 2 + hash2(i, 341) * 6, floorY + 0.18, fz + 2.4 + hash2(i, 342) * 2.5);
      bone.rotation.set(Math.PI / 2, 0, hash2(i, 343) * 3); bone.castShadow = true; g.add(bone);
    }
    this.scene.add(g);
  }

  // Cave darkness factor for a position: 0 outside, 1 deep inside.
  // Entrance light spill: fades in along the tunnel, full in the chamber.
  caveDarkAt(x, z) {
    const cave = this.cave;
    if (!cave) return 0;
    const R = cave.chamberRadius ?? 17;
    const dChamber = Math.hypot(x - cave.x, z - cave.z);
    if (dChamber < R) return Math.min(1, 0.72 + (R - dChamber) / R * 0.45);
    const ez = cave.entranceZ ?? cave.z + R + 6;
    if (Math.abs(x - cave.x) < 3.4 && z > cave.z && z < ez + 3)
      return Math.max(0, Math.min(0.78, (ez + 3 - z) / (ez - cave.z) * 0.95));
    return 0;
  }

  setLamp(on) {
    this.lampOn = !!on;
    if (this.lampLight) this.lampLight.intensity = this.lampOn ? 55 : 0;
    if (this.lampGlass) {
      this.lampGlass.material.emissiveIntensity = this.lampOn ? 2.6 : 0.04;
      this.lampGlass.material.color.set(this.lampOn ? 0xffd9a0 : 0x8a7a5c);
    }
    if (this.hud?.setLamp) this.hud.setLamp(this.lampOn);
  }
  toggleLamp() { this.setLamp(!this.lampOn); this.save(); }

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
    const scarfMat = M(0x9c4a38);
    this.appearanceMats = { skin, hair, hat: hatMat, shirt, shirtDk, pants: trousers,
      shoes: bootMat, scarf: scarfMat, pack: packMat, packDk };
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
    const hairCap = add(head, new THREE.SphereGeometry(0.148, 12, 8), hair, 0, 0.13, 0.035, 0.94, 0.92, 0.98);
    const hairBun = add(head, new THREE.SphereGeometry(0.085, 10, 8), hair, 0, 0.24, 0.13);
    const hairMohawk = add(head, new THREE.BoxGeometry(0.045, 0.16, 0.26), hair, 0, 0.27, 0.01);
    hairBun.visible = hairMohawk.visible = false;
    this.hairMeshes = { cap: hairCap, bun: hairBun, mohawk: hairMohawk, bald: new THREE.Group() };
    add(head, new THREE.ConeGeometry(0.028, 0.07, 6), skin, 0, 0.075, -0.15).rotation.x = -Math.PI/2.3; // nose
    for (const sx of [-1, 1]) add(head, new THREE.SphereGeometry(0.016, 6, 6), hair, sx*0.052, 0.115, -0.132);
    const hatGroup = new THREE.Group(); head.add(hatGroup);
    const hatBrim = new THREE.Group(); hatGroup.add(hatBrim);
    add(hatBrim, new THREE.CylinderGeometry(0.235, 0.255, 0.035, 14), hatMat, 0, 0.205, 0);
    add(hatBrim, new THREE.CylinderGeometry(0.135, 0.155, 0.14, 12), hatMat, 0, 0.285, 0);
    add(hatBrim, new THREE.CylinderGeometry(0.158, 0.16, 0.045, 12), leather, 0, 0.23, 0);
    const hatCap = new THREE.Group(); hatCap.visible = false; hatGroup.add(hatCap);
    add(hatCap, new THREE.SphereGeometry(0.155, 12, 8), hatMat, 0, 0.16, 0, 0.95, 0.75, 1);
    add(hatCap, new THREE.BoxGeometry(0.20, 0.025, 0.16), hatMat, 0, 0.17, -0.19); // cap peak
    this.hatGroup = hatGroup; this.hatBrim = hatBrim; this.hatCap = hatCap;
    const scarf = add(neck, new THREE.TorusGeometry(0.105, 0.045, 8, 14), scarfMat, 0, 0.02, 0);
    scarf.rotation.x = Math.PI / 2.25;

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

    // Field lamp in the left hand: cage, glass, handle. Dark until the
    // player switches it on (L / HUD button) — caves stay black without it.
    const lampG = new THREE.Group();
    lampG.position.set(0, -0.40, -0.03); aL.el.add(lampG);
    const cageMat = M(0x3d3a36, 0.55);
    const lampGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.13, 10),
      new THREE.MeshStandardMaterial({ color: 0x8a7a5c, roughness: 0.35,
        emissive: 0xffb45c, emissiveIntensity: 0.04 }));
    lampGlass.position.y = -0.10; lampG.add(lampGlass);
    for (const [lx, lz] of [[-0.07,-0.07],[0.07,-0.07],[-0.07,0.07],[0.07,0.07]]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.17, 0.016), cageMat);
      post.position.set(lx, -0.10, lz); lampG.add(post);
    }
    const lampTop = new THREE.Mesh(new THREE.ConeGeometry(0.105, 0.07, 10), cageMat);
    lampTop.position.y = 0.005; lampG.add(lampTop);
    const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.045, 10), cageMat);
    lampBase.position.y = -0.19; lampG.add(lampBase);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.011, 6, 12, Math.PI), cageMat);
    handle.position.y = 0.04; lampG.add(handle);
    this.lampMesh = lampG; this.lampGlass = lampGlass;
    // Equipped gear visible on the body (inventory system).
    const gear = {};
    { // binoculars: twin barrels on a chest strap
      const bg = new THREE.Group(); bg.position.set(0, 0.30, -0.24); torso.add(bg);
      for (const sx of [-1, 1]) {
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.16, 10), cageMat);
        barrel.rotation.x = Math.PI / 2; barrel.position.set(sx * 0.062, 0, 0); barrel.castShadow = true; bg.add(barrel);
        const lens = new THREE.Mesh(new THREE.CircleGeometry(0.04, 10),
          new THREE.MeshStandardMaterial({ color: 0x2a4a6a, roughness: 0.2 }));
        lens.position.set(sx * 0.062, 0, -0.085); lens.rotation.y = Math.PI; bg.add(lens);
      }
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.04, 0.05), cageMat); bg.add(bridge);
      gear.binoculars = bg;
    }
    { // camera: body + lens on chest
      const cg = new THREE.Group(); cg.position.set(0.17, 0.22, -0.22); torso.add(cg);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.11, 0.07), cageMat);
      body.castShadow = true; cg.add(body);
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.045, 0.06, 10), M(0x22201e, 0.4));
      lens.rotation.x = Math.PI / 2; lens.position.z = -0.06; cg.add(lens);
      gear.camera = cg;
    }
    { // journal: book at the belt
      const jg = new THREE.Group(); jg.position.set(-0.24, 0.02, -0.10); hips.add(jg);
      const book = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.16), M(0x7a3b2e));
      book.castShadow = true; jg.add(book);
      const pages = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.20, 0.145), M(0xe8dfc8));
      pages.position.x = -0.004; jg.add(pages);
      gear.journal = jg;
    }
    gear.lamp = lampG;
    this.gearMeshes = gear;
    this.lampLight = new THREE.PointLight(0xffb45c, 0, 42, 1.55);
    this.scene.add(this.lampLight);
    if (this.lampOn) this.setLamp(true);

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
    this.player = { group: g, pos: new THREE.Vector3(), heading: 0, speed: 0, walkCycle: 0, crouch: false, crouchAmt: 0, water: "dry", waterDepth: 0, idleT: 0, vy: 0, jumpY: 0, grounded: true, runToggle: false };
  }

  _input(canvas) {
    this.keys = new Set(); this.joy = { x: 0, y: 0, active: false, id: null };
    this.look = { id: null, lx: 0, ly: 0 };
    addEventListener("keydown", e => {
      if (e.code === "Escape") { // exit whatever view is open, topmost first
        if (this.hud?.customizerOpen?.()) this.closeView("customizer");
        else if (this.hud?.controlsOpen?.()) this.closeView("controls");
        else if (this.binoculars) this.closeView("binoculars");
        else if (this.cameraView) this.closeView("camera");
        else if (this.hud?.journalOpen?.()) this.closeView("journal");
        else if (this.hud?.inventoryOpen?.()) this.closeView("inventory");
        else if (this._mapOpen) this.closeView("map");
        return;
      }
      if (/^(TEXTAREA|INPUT)$/.test(e.target?.tagName || "")) return; // typing notes
      if (e.code.startsWith("Arrow") || e.code.startsWith("Page")) e.preventDefault();
      if (e.code === "KeyV" || e.code === "Home") this.resetLook();
      this.keys.add(e.code); if (e.code === "KeyC" && !e.repeat) this.setCrouch(!this.player.crouch);
      if (e.code === "KeyL" && !e.repeat) this.toggleLamp();
      if (e.code === "Space" && !e.repeat) { e.preventDefault(); this.jump(); }
      if (e.code === "KeyE" && !e.repeat) this.interact();
      if (!e.repeat && /^Digit[1-9]$/.test(e.code)) {
        const item = this.items[Number(e.code.slice(5)) - 1];
        if (item) this.equip(item.id, true);
      }
      if (!e.repeat && e.code === "KeyM") this.toggleMap();
      if (!e.repeat && e.code === "KeyI") {
        if (!this.hud?.inventoryOpen?.()) this.closeAllViews("inventory");
        this.hud?.toggleInventory?.();
      }
      if (!e.repeat) {
        const item = (this.items || []).find(i => i.key === e.code);
        if (item && item.id !== "lamp") this.equip(item.id, true); // L handled above
      }
    });
    addEventListener("keyup", e => { if (e.code === "Space") e.preventDefault(); this.keys.delete(e.code); });
    canvas.style.touchAction = "none";
    this._pointers = new Map(); this._pinchD = 0;
    const stick = this.hud?.stick;
    canvas.addEventListener("pointerdown", e => {
      canvas.setPointerCapture(e.pointerId);
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this._pointers.size === 2) {
        const [a, b] = [...this._pointers.values()];
        this._pinchD = Math.hypot(a.x - b.x, a.y - b.y);
        this.joy.active = false; this.joy.x = this.joy.y = 0; if (stick) stick.hidden = true;
        this.look.id = null;
        return;
      }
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
      if (this._pointers.has(e.pointerId)) this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this._pointers.size === 2) { // pinch zoom (mobile convention)
        const [a, b] = [...this._pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this._pinchD > 0) this.camDist = THREE.MathUtils.clamp((this.camDist || 11) * this._pinchD / Math.max(20, d), 5, 26);
        this._pinchD = d;
        return;
      }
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
      this._pointers.delete(e.pointerId); this._pinchD = 0;
      if (e.pointerId === this.joy.id) { this.joy.active = false; this.joy.x = this.joy.y = 0; if (stick) stick.hidden = true; }
      if (e.pointerId === this.look.id) this.look.id = null;
    };
    canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end);
    canvas.addEventListener("wheel", e => {
      this.camDist = THREE.MathUtils.clamp((this.camDist || 11) + Math.sign(e.deltaY) * 1.6, 5, 26);
    }, { passive: true });
    this.camDist = 11;
    if (this.hud?.lampBtn) {
      this.hud.lampBtn.addEventListener("click", () => this.toggleLamp());
      if (this.hud.setLamp) this.hud.setLamp(this.lampOn);
    }
    const wire = (btn, fn) => btn?.addEventListener("click", fn);
    wire(this.hud?.jumpBtn, () => this.jump());
    wire(this.hud?.crouchBtn, () => this.setCrouch(!this.player.crouch));
    wire(this.hud?.runBtn, () => this.setRunToggle(!this.player.runToggle));
    wire(this.hud?.interactBtn, () => this.interact());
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
    // Cave: mound shell blocks except the entrance tunnel; chamber wall
    // and tunnel walls contain the player once inside. No gate — the
    // tunnel is always open, the lamp only decides whether you can see.
    const cave = this.cave;
    if (cave) {
      const R = cave.chamberRadius ?? 17, ez = cave.entranceZ ?? cave.z + R + 6;
      const dx = p.pos.x - cave.x, dz = p.pos.z - cave.z;
      const d = Math.hypot(dx, dz);
      const inTunnel = Math.abs(dx) < 3.4 && p.pos.z > cave.z - 2 && p.pos.z < ez + 6;
      const inside = d < R || inTunnel;
      if (!inside && d < R + 10.5 && !(Math.abs(dx) < 4.2 && p.pos.z > cave.z)) {
        // push out of the mound shell
        const rr = R + 10.5;
        if (d > 0.01) { p.pos.x = cave.x + dx / d * rr; p.pos.z = cave.z + dz / d * rr; p.colliding = true; }
      }
      if (d < R + 2 && !inTunnel && d > R - 1.6) {
        const rr = R - 1.6;
        p.pos.x = cave.x + dx / d * rr; p.pos.z = cave.z + dz / d * rr; p.colliding = true;
      }
      if (p.pos.z > cave.z + 5 && p.pos.z < ez + 6 && Math.abs(dx) < 7 && d > R - 6)
        p.pos.x = cave.x + THREE.MathUtils.clamp(dx, -2.15, 2.15); // tunnel walls
    }
  }

  resetLook() { this.lookTimer = 0; this.pitchOffset = 0; this._resettingLook = true; }

  jump() {
    const p = this.player;
    if (p.crouch) this.setCrouch(false); // jumping stands you up
    if (!p.grounded) return;
    p.vy = p.water === "swim" ? 3.2 : 7.6; // buoyancy: weaker hop from water
    p.grounded = false;
  }
  interact() {
    const it = this._interactable;
    if (!it) return;
    this._interacted = it.id;
    if (it.id === "triceratops") {
      const n = this._nearestHerd();
      const entry = `Day ${this.clock.day} (${this.clock.phase}) — ${n?.herd.label || "Animal"}: ` +
        `${n?.herd.sp?.note || ""} Sketched from a respectful distance.`;
      this.notes = (this.notes ? this.notes + "\n\n" : "") + entry;
      this._verbMsg = `Sketched in your journal: ${n?.herd.label || "Triceratops"} — tap Journal to read it`;
    }
    else if (it.id === "fossil") this._verbMsg = "Sketched in the journal: ribcage, seven ribs, no skull in reach of the light";
    else if (it.id === "nesting") this._verbMsg = "Egg mounds, still warm from the sun. You back away quietly";
    else if (it.id === "cave") { this.toggleLamp(); this._verbMsg = this.lampOn ? "Lamp lit. The dark steps back" : "Lamp out. The dark returns"; }
    this._verbMsgT = 4;
    this.save();
  }

  _snapPlayerToGround() {
    // No walking on water (Dec 28 playtest): feet follow terrain under
    // water (wade, water rises knees->waist); deeper than waist = swim,
    // body prone at surface with head above.
    const p = this.player;
    const h = this.heightfield.heightAt(p.pos.x, p.pos.z);
    p.waterDepth = Math.max(0, this.heightfield.waterLevel - h);
    p.water = waterMode(p.waterDepth);
    p.pos.y = (p.water === "swim" ? this.heightfield.waterLevel - 0.38 : h) + (p.jumpY || 0);
    p.group.position.copy(p.pos);
    p.group.rotation.x = p.water === "swim" ? 1.05 : 0; // head toward movement
  }

  _updatePlayer(dt) {
    // Camera-relative movement (modern third-person convention, Dec 28
    // research): WASD / left stick move relative to the CAMERA — W away
    // from camera, D screen-right — and the character turns smoothly
    // toward the move direction. Camera orbit is independent (right-side
    // drag). Supersedes pure tank controls, which were a fixed-camera
    // workaround; Akito's free-look + ease-back-behind are kept.
    const p = this.player, k = this.keys;
    let strafe = this.joy.x, fwd = -this.joy.y;
    if (k.has("KeyW") || k.has("ArrowUp")) fwd += 1;
    if (k.has("KeyS") || k.has("ArrowDown")) fwd -= 1;
    if (k.has("KeyA") || k.has("ArrowLeft")) strafe -= 1;
    if (k.has("KeyD") || k.has("ArrowRight")) strafe += 1;
    const mag = this.customizing ? 0 : Math.min(1, Math.hypot(strafe, fwd));
    const viewHeading = this.camYaw + Math.PI; // direction camera looks
    const moveX = Math.sin(viewHeading) * fwd - Math.cos(viewHeading) * strafe;
    const moveZ = Math.cos(viewHeading) * fwd + Math.sin(viewHeading) * strafe;
    const hasMove = mag > 0.08;
    if (hasMove) {
      const desired = Math.atan2(moveX, moveZ);
      p.heading = angleLerp(p.heading, desired, Math.min(1, dt * 9)); // smooth turn-to-move
    }
    const run = k.has("ShiftLeft") || k.has("ShiftRight") || p.runToggle || (this.joy.active && mag > 0.94); // full stick push runs; keyboard W must not
    if (run && hasMove && p.crouch) this.setCrouch(false); // push to run = stand up
    const crouching = p.crouch && p.water !== "swim";
    const baseSpeed = this.binoculars ? 1.6 : crouching ? 2.2 : run ? 8.5 : 4.6; // crouch-walk: slow, never stuck
    const maxSpeed = baseSpeed * waterSpeedScale(p.waterDepth || 0) * (p.softSlow ? 0.72 : 1); // push through foliage
    // Slope ahead along facing: climb slower, step up small ledges,
    // too steep blocks/slides. No treadmill.
    const aheadX = p.pos.x + Math.sin(p.heading) * 2.2;
    const aheadZ = p.pos.z + Math.cos(p.heading) * 2.2;
    const grade = p.water === "swim" ? 0
      : (this.heightfield.heightAt(aheadX, aheadZ) - this.heightfield.heightAt(p.pos.x, p.pos.z)) / 2.2;
    p.grade = grade;
    let slopeScale = slopeSpeedScale(grade);
    if (slopeScale === 0 && grade * 2.2 < 0.55) slopeScale = 0.55; // step-up ledge
    const targetSpeed = maxSpeed * mag * slopeScale;
    p.speed = lerp(p.speed, targetSpeed, Math.min(1, dt * (hasMove ? 6 : 8)));
    if (Math.abs(p.speed) < 0.02 && !hasMove) p.speed = 0;
    const prevX = p.pos.x, prevZ = p.pos.z;
    p.pos.x += Math.sin(p.heading) * p.speed * dt;
    p.pos.z += Math.cos(p.heading) * p.speed * dt;
    // Slope slide: on ground too steep to stand, gravity pulls downhill.
    if (p.grounded && p.water !== "swim") {
      const e = 1.6, hf = this.heightfield;
      const gx = (hf.heightAt(p.pos.x + e, p.pos.z) - hf.heightAt(p.pos.x - e, p.pos.z)) / (2 * e);
      const gz = (hf.heightAt(p.pos.x, p.pos.z + e) - hf.heightAt(p.pos.x, p.pos.z - e)) / (2 * e);
      const g = Math.hypot(gx, gz);
      if (g > 1.15) { p.pos.x -= gx / g * dt * 3.2; p.pos.z -= gz / g * dt * 3.2; }
    }
    // Jump/gravity arc (buoyancy handled in jump()).
    if (!p.grounded) {
      p.vy -= 22 * dt;
      p.jumpY += p.vy * dt;
      if (p.jumpY <= 0) { p.jumpY = 0; p.vy = 0; p.grounded = true; }
    }
    // Soft world boundary: bluffs + hard clamp 30 m inside terrain edge.
    const lim = this.heightfield.size / 2 - 30;
    p.pos.x = THREE.MathUtils.clamp(p.pos.x, -lim, lim);
    p.pos.z = THREE.MathUtils.clamp(p.pos.z, -lim, lim);
    this._collide();
    const moved = Math.hypot(p.pos.x - prevX, p.pos.z - prevZ);
    p.blocked = hasMove && moved < Math.abs(p.speed) * dt * 0.25;
    if (p.blocked) p.speed = lerp(p.speed, 0, Math.min(1, dt * 10));
    this._snapPlayerToGround();
    // Model front is local -Z; heading is the movement vector
    // (sin,cos). rotation.y=heading pointed the face AT the camera
    // (walking backwards, Dec 28 playtest) — offset by PI so the
    // backpack faces the camera and the face points where we walk.
    p.group.rotation.y = p.heading + Math.PI;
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
    if (k.has("Comma")) lookTurn += 1;   // look left (E is interact)
    if (k.has("Period")) lookTurn -= 1;  // look right
    if (k.has("KeyR") || k.has("PageUp")) lookPitch -= 1; // look up
    if (k.has("KeyF") || k.has("PageDown")) lookPitch += 1; // look down
    if (lookTurn || lookPitch) {
      this.camYaw += lookTurn * 1.7 * dt;
      this.pitchOffset = THREE.MathUtils.clamp((this.pitchOffset || 0) + lookPitch * 1.1 * dt, -0.55, 0.85);
      this.lookTimer = 3.5; this._resettingLook = false;
    }
    if (this.lookTimer > 0) this.lookTimer -= dt;
    const active = hasMove;
    if ((active || this._resettingLook) && this.look.id == null && this.lookTimer <= 0) {
      this.camYaw = angleLerp(this.camYaw, p.heading + Math.PI, dt * (this._resettingLook ? 7 : 0.45)); // gentle follow, orbit stays yours
      if (Math.abs(((this.camYaw - p.heading - Math.PI + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < 0.02) this._resettingLook = false;
    }
    // Camera follow. Pitch follows terrain slope (look up uphill, down
    // downhill) smoothly; manual drag pitch eases back while moving.
    if ((active || this._resettingLook) && this.look.id == null && this.lookTimer <= 0) this.pitchOffset = lerp(this.pitchOffset || 0, 0, Math.min(1, dt * 1.2));
    const slopePitch = Math.atan(p.grade || 0) * 0.5;
    this._effPitch = lerp(this._effPitch ?? this.camPitch,
      THREE.MathUtils.clamp(this.camPitch + (this.pitchOffset || 0) - slopePitch, -0.25, 1.15),
      Math.min(1, dt * 3.5));
    let dist = lerp(this.camDist || 11, 4.4, this.caveDark || 0); // closer camera underground
    const ep = this._effPitch;
    { // Boom collision: shorten before terrain, tree trunks, cave walls.
      const dirX = Math.sin(this.camYaw) * Math.cos(ep), dirZ = Math.cos(this.camYaw) * Math.cos(ep);
      const dirY = Math.sin(ep);
      for (let i = 3; i <= 12; i++) {
        const d = dist * i / 12;
        const sx = p.pos.x + dirX * d, sz = p.pos.z + dirZ * d, sy = p.pos.y + 2.2 + dirY * d;
        let hit = sy < this.heightfield.heightAt(sx, sz) + 0.55;
        if (!hit && this._colHash)
          hit = this._nearby(this._colHash, sx, sz).some(c => Math.hypot(sx - c.x, sz - c.z) < c.r + 0.35);
        if (!hit && this.cave && (this.caveDark || 0) > 0.05) {
          const cd = Math.hypot(sx - this.cave.x, sz - this.cave.z);
          hit = (cd > (this.cave.chamberRadius ?? 17) - 0.8 && sz < this.cave.z + 8) ||
                sy > this.cave.floorY + 6.6; // stay under the cave roof
        }
        if (hit) { dist = Math.max(2.2, dist * (i - 1) / 12); break; }
      }
    }
    const cx = p.pos.x + Math.sin(this.camYaw) * Math.cos(ep) * dist;
    const cz = p.pos.z + Math.cos(this.camYaw) * Math.cos(ep) * dist;
    let cy = Math.max(p.pos.y + 2.2 + Math.sin(ep) * dist,
      this.heightfield.heightAt(cx, cz) + 1.2);
    if (this.cave && (this.caveDark || 0) > 0.05) cy = Math.min(cy, this.cave.floorY + 6.4);
    if (this.customizing) {
        const fh = this._custHeading ?? p.heading; // in front of explorer (face side)
        this.camera.position.set(p.pos.x + Math.sin(fh) * 3.4, p.pos.y + 1.55, p.pos.z + Math.cos(fh) * 3.4);
        this.camera.lookAt(p.pos.x, p.pos.y + 1.05, p.pos.z);
      } else {
        this.camera.position.lerp(new THREE.Vector3(cx, cy, cz), Math.min(1, dt * 7));
    this.camera.lookAt(p.pos.x, p.pos.y + 2.0 + Math.tan(slopePitch) * dist * 0.55, p.pos.z);
      }
    this.sky.position.copy(this.camera.position);
    // Cave darkness eases with depth; lamp light rides in the left hand.
    const darkTarget = this.caveDarkAt(p.pos.x, p.pos.z);
    this.caveDark = lerp(this.caveDark || 0, darkTarget, Math.min(1, dt * 3.2));
    this.inCave = darkTarget > 0.25;
    if (this.lampLight) {
      const lp = new THREE.Vector3();
      this.lampGlass.getWorldPosition(lp);
      this.lampLight.position.copy(lp);
      if (this.lampOn)
        this.lampLight.intensity = 55 * (1 + Math.sin(p.idleT * 11.3) * 0.035 + Math.sin(p.idleT * 23.7) * 0.025);
    }
    if (this.hud?.showVerb) {
      let verb = ""; this._interactable = null;
      if (this._verbMsgT > 0) { this._verbMsgT -= dt; verb = this._verbMsg || ""; }
      else if (this._nearestHerd() && this._nearestHerd().d < 42) {
        const n = this._nearestHerd();
        verb = n.herd.alarm > 0.5
          ? (n.herd.sp?.predator ? `The ${n.herd.sp.name} is watching you — back away slowly`
             : n.herd.sp?.flee ? `The ${n.herd.sp.name} group is about to bolt — freeze, or back off`
             : "It has turned to face you — back away slowly")
          : `Tap Use (or press E) to sketch the ${n.herd.label.toLowerCase()}`;
        this._interactable = { id: "triceratops" };
      }
      else if (this.fossilPos && Math.hypot(p.pos.x - this.fossilPos.x, p.pos.z - this.fossilPos.z) < 7) {
        verb = "Tap Use (or press E) to sketch the fossil bed — a great ribcage in cave earth";
        this._interactable = { id: "fossil" };
      } else if ((this.world.habitats || []).some(hb => hb.kind === "nesting" &&
               Math.hypot(p.pos.x - hb.x, p.pos.z - hb.z) < 22)) {
        verb = "Tap Use (or press E) to look closer — egg mounds on the sandy levee. Tread softly";
        this._interactable = { id: "nesting" };
      } else if (this.cave && !this.inCave &&
               Math.hypot(p.pos.x - this.cave.x, p.pos.z - (this.cave.entranceZ ?? this.cave.z + 23)) < 13) {
        verb = this.lampOn ? "The Bone Cave — lamp lit, mind the dark" : "Tap Use (or press E) to light your lamp — a cave mouth, dark inside";
        this._interactable = { id: "cave" };
      }
      if (!verb && this._trackPts && this._nearestHerd()?.d > 60) {
        // Near fresh prints? Point along the sign toward the herd.
        this._trackCheckT = (this._trackCheckT || 0) - dt;
        if (this._trackCheckT <= 0) {
          this._trackCheckT = 0.6;
          this._nearTrack = this._trackPts.some(t => Math.hypot(t.x - p.pos.x, t.z - p.pos.z) < 5);
        }
        if (this._nearTrack) {
          const tri = (this.herds || []).filter(h => h.species === "triceratops")
            .sort((a, b) => Math.hypot(a.center.x - p.pos.x, a.center.z - p.pos.z)
                          - Math.hypot(b.center.x - p.pos.x, b.center.z - p.pos.z))[0];
          if (tri) verb = `Fresh three-toed tracks — a Triceratops passed here, heading ${this._compassWord(tri.center.x - p.pos.x, tri.center.z - p.pos.z)}`;
        }
      }
      if (!verb && this.binoculars) {
        const t = this.scoutTarget();
        verb = t ? `Binoculars: ${t.name}, about ${t.d} m` : "Binoculars: open valley, nothing named in view";
      }
      if (verb !== this._verb) { this._verb = verb; this.hud.showVerb(verb); }
      const states = [];
      if (p.crouch && p.water !== "swim") states.push("Crouching — tap Crouch to stand");
      if (p.water === "swim") states.push("Swimming");
      else if (p.water === "wade") states.push("Wading");
      if (this.binoculars) states.push("Binoculars");
      if (this.cameraView) states.push("Camera");
      if (p.runToggle) states.push("Running");
      if (this.lampOn) states.push("Lamp on");
      const stateText = states.join(" · ");
      if (stateText !== this._stateText) { this._stateText = stateText; this.hud.setState?.(stateText); }
      this.hud.setInteract?.(!!this._interactable);
    }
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
    // Inside the cave, daylight dies with depth: near-black without the
    // lamp, only a faint spill near the entrance.
    const dark = this.caveDark || 0, keep = 1 - dark * 0.985;
    this.sun.color.copy(sky.sun); this.sun.intensity = sky.si * keep;
    this.sun.castShadow = elevation > 0.02 && dark < 0.6;
    this.hemi.color.copy(sky.hor); this.hemi.intensity = sky.hi * keep + dark * 0.012;
    this.moon.intensity = (elevation < -0.08 ? 1.4 : elevation < 0.05 ? 0.45 : 0) * keep; // blue-silver moonlight
    if (dark > 0.02) {
      this.scene.fog.color.copy(sky.fog).lerp(new THREE.Color(0x050403), dark);
      this.scene.fog.near = lerp(this.scene.fog.near, 4, dark);
      this.scene.fog.far = lerp(this.scene.fog.far, 60, dark);
    }
    this.moon.position.set(p.x - sunDir.x * 300, p.y + 260, p.z - sunDir.z * 300);
    this.starMat.opacity = THREE.MathUtils.clamp((-elevation - 0.02) * 3.4, 0, 1);
    const c = this.camera.position;
    this.sunBall.position.copy(c).addScaledVector(sunDir, 2200);
    this.sunBall.visible = elevation > -0.12 && dark < 0.5;
    this.sunBall.material.color.copy(sky.sun);
    this.moonBall.position.set(c.x - sunDir.x * 2200, c.y + Math.max(0.25, -elevation) * 1500, c.z - sunDir.z * 2200);
    this.moonBall.visible = elevation < 0.12 && dark < 0.5;
    this.waterMat.uniforms.color.value.copy(sky.top).lerp(new THREE.Color(0x1d4e63), 0.55);
    if (this.hud) {
      this.hud.setClock(this.clock.phase, formatTime(t), this.clock.day);
      this.hud.setHeading(THREE.MathUtils.radToDeg(Math.atan2(Math.sin(this.player.heading), -Math.cos(this.player.heading)))); // bearing: N=-z, E=+x
    }
  }

  start() {
    this._last = performance.now(); this._frames = 0; this._fpsT = 0; this.fps = 0;
    const loop = now => {
      requestAnimationFrame(loop);
      const dt = THREE.MathUtils.clamp((now - this._last) / 1000, 0, 0.05); this._last = now;
      this.clock.update(dt);
      this._updatePlayer(dt);
      this._visitT = (this._visitT || 0) - dt;
      if (this._visitT <= 0) { this._visitT = 1.2; this._markVisited(); if (this._mapOpen) this._drawMap();
        const wd = this.heightfield.waterDistAt(this.player.pos.x, this.player.pos.z);
        this.audio.update({ phase: this.clock.phase, caveDark: this.caveDark || 0,
          waterNear: Math.max(0, 1 - wd / 90) * 0.09 }); }
      // Footsteps synced to stride phase; surface from biome/water/cave.
      { const p = this.player, stride = Math.floor(p.walkCycle / Math.PI);
        if (stride !== this._lastStride && Math.abs(p.speed) > 0.4 && p.grounded) {
          this._lastStride = stride;
          const surf = p.water !== "dry" ? "water" : (this.caveDark || 0) > 0.3 ? "cave"
            : this.heightfield.biomeAt(p.pos.x, p.pos.z);
          this.audio.footstep(surf === "floodplain" || surf === "woodland" || surf === "riparian" ? "forest" : surf,
            Math.abs(p.speed) > 6);
        } }
      // Dinosaur calls: random nearby group, spatialized.
      this._audioCallT = (this._audioCallT ?? 6) - dt;
      if (this._audioCallT <= 0) {
        this._audioCallT = 5 + Math.random() * 9;
        const near = (this.herds || []).filter(h => h.sp?.call && (h.playerDist ?? 999) < 620);
        if (near.length) {
          const h = near[Math.floor(Math.random() * near.length)];
          const dx = h.center.x - this.player.pos.x, dz = h.center.z - this.player.pos.z;
          const d = Math.max(1, Math.hypot(dx, dz));
          const view = this.camYaw + Math.PI;
          const pan = Math.max(-1, Math.min(1, (dx * -Math.cos(view) + dz * Math.sin(view)) / d * -1));
          this.audio.call(h.sp.call, d, pan, h.sp.len || 4);
        }
      }
      // Big-animal footfalls when a large animal walks nearby.
      this._footfallT = (this._footfallT ?? 1) - dt;
      if (this._footfallT <= 0) {
        this._footfallT = 0.9;
        for (const h of this.herds || []) {
          if ((h.sp?.len || 0) < 6 || (h.playerDist ?? 999) > 85) continue;
          const moving = h.members.some(m => m.speed > 0.25);
          if (moving) { this.audio.thump(Math.min(0.8, 26 / Math.max(14, h.playerDist)), 0); break; }
        }
      }
      this._updateFauna(dt); this._updateSmallLife(dt);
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
      camYaw: +this.camYaw.toFixed(3), lamp: !!this.lampOn,
      inCave: !!this.inCave, equipped: this.equipped, binoculars: !!this.binoculars, cameraView: !!this.cameraView, crouch: !!this.player.crouch, runToggle: !!this.player.runToggle, customizing: !!this.customizing, herd: this.herd ? { behavior: this.herd.behavior, alarm: +this.herd.alarm.toFixed(2), members: this.herd.members.length, center: { x: Math.round(this.herd.center.x), z: Math.round(this.herd.center.z) }, playerDist: Math.round(this.herd.playerDist || 0) } : null,
      herds: (this.herds || []).map(h => ({ label: h.label, members: h.members.length, behavior: h.behavior,
        center: { x: Math.round(h.center.x), z: Math.round(h.center.z) }, playerDist: Math.round(h.playerDist || 0),
        visible: h.members[0]?.group.visible })), mapOpen: !!this._mapOpen,
      facing: { groupRotY: +this.player.group.rotation.y.toFixed(3), heading: +this.player.heading.toFixed(3) }, appearance: this.appearance, photos: (this.photos || []).length, grounded: !!this.player.grounded, jumpY: +(this.player.jumpY || 0).toFixed(2), caveDark: +(this.caveDark || 0).toFixed(2),
      biome: this.heightfield.biomeAt(this.player.pos.x, this.player.pos.z), vegetation: this.vegCounts };
  }
}

export function createEngine(opts) { return new Engine(opts); }
export { Clock, phaseForTime, formatTime, Heightfield, riverCenterX };
