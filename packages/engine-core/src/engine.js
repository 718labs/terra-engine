// Terra Engine core: renderer, chunked terrain, sky/clock, vegetation,
// water, third-person player, touch + keyboard/mouse input. Phase 0.
import * as THREE from "three";
import { Clock, phaseForTime, formatTime, sunAngles } from "./clock.js";
import { Heightfield, hash2, fbm, riverCenterX } from "./terrain.js";
import { tankStep, angleLerp, waterMode, waterSpeedScale, slopeSpeedScale } from "./controls.js";
import { TerraAudio } from "./audio.js";
import { createBrain, stepGroup } from "@terra/engine-entities";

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
  triceratops: { name:"Triceratops", plan:"quad", len:8.5, h:2.9, color:0x8a6f4d, accent:0xb56a3c, feature:"frill", speed:1.35, alarm:20, call:"grunt", note:"Low browser; beak crops, dental batteries shear. Horns/frill: display and rival contests first, defense second." },
  torosaurus: { name:"Torosaurus", plan:"quad", len:8.8, h:2.9, color:0x6f7a5e, accent:0xc2a15a, feature:"frill-long", speed:1.3, alarm:20, call:"grunt", note:"Rare, with a huge frill pierced by two great windows. Whether it is its own genus or a very old Triceratops is still argued." },
  leptoceratops: { name:"Leptoceratops", plan:"quad", len:2.0, h:0.9, color:0xa8895a, accent:0x7a9a5e, feature:"frill-small", speed:1.6, alarm:14, call:"chirp", note:"Small hornless ceratopsian, ~2 m; probably browsed low and bolted for cover." },
  edmontosaurus: { name:"Edmontosaurus", plan:"quad", len:12, h:3.4, color:0x7a7a52, accent:0xd9c9a3, feature:"duckbill", speed:1.7, alarm:26, flee:true, call:"honk", note:"Enormous duck-billed hadrosaur, among the commonest Hell Creek herbivores; likely herds/family groups. Healed T. rex bite on a tail proves it was hunted alive." },
  ankylosaurus: { name:"Ankylosaurus", plan:"quad", len:7.5, h:1.7, color:0x55503e, accent:0x8a7a52, feature:"armor-club", speed:0.8, alarm:12, call:"groan", note:"Heavily armored low browser with a fused tail club; scant fossils, unhurried. Nearly impossible to startle." },
  pachycephalosaurus: { name:"Pachycephalosaurus", plan:"biped", len:4.5, h:1.9, color:0x9a6a48, accent:0xe8dcc0, feature:"dome", speed:2.0, alarm:16, flee:true, call:"bark", note:"Dome skull up to ~22 cm thick; combat injuries fit flank-butting/display more than head-on ramming." },
  thescelosaurus: { name:"Thescelosaurus", plan:"biped", len:3.4, h:1.2, color:0x6e8a4e, accent:0xd9c98a, feature:"beak", speed:2.6, alarm:15, flee:true, call:"chirp", note:"Small beaked ornithopod, common in the record; quick, everywhere — the tutorial animal." },
  struthiomimus: { name:"Struthiomimus", plan:"biped", len:4.2, h:2.0, color:0xb09a72, accent:0x5e4a32, feature:"ostrich", speed:3.4, alarm:24, flee:true, call:"trill", note:"Ostrich-mimic ornithomimid (S. sedens in Hell Creek); long legs, toothless beak, likely omnivore. Skittish flock." },
  anzu: { name:"Anzu", plan:"biped", len:3.5, h:1.8, color:0x5e4a6e, accent:0xd9a83c, feature:"crest-beak", speed:2.2, alarm:16, flee:true, call:"trill", note:"Caenagnathid 'chicken from hell': crest, toothless beak, and feathered arms like its close relatives." },
  tyrannosaurus: { name:"Tyrannosaurus rex", plan:"theropod", len:12, h:3.8, color:0x6e4f36, accent:0x3e2f22, feature:"rex", speed:1.9, alarm:30, predator:true, call:"rumble", note:"Solitary apex predator with bone-crushing jaws. It does not roar — a low, closed-mouth rumble fits its living relatives, birds and crocodylians." },
  dakotaraptor: { name:"Dakotaraptor", plan:"theropod", len:5.5, h:1.9, color:0x7a4a34, accent:0xd98a4e, feature:"raptor", speed:3.0, alarm:20, predator:true, call:"hiss", note:"Giant dromaeosaur, feathered — quill knobs on the arm prove it. It may have hunted in pairs." },
  acheroraptor: { name:"Acheroraptor", plan:"theropod", len:2.3, h:0.9, color:0x8a5e3a, accent:0xe0b06a, feature:"raptor", speed:3.2, alarm:14, predator:true, nocturnal:true, call:"chirp", note:"Small velociraptorine; its teeth are common in Hell Creek. A hunter of dusk and night." },
  quetzalcoatlus: { name:"Giant azhdarchid", plan:"pterosaur", len:6, h:3.2, color:0xc2b096, accent:0xa8432e, feature:"wings", speed:2.4, alarm:22, soar:true, call:"croak", note:"Azhdarchid pterosaur, giraffe-tall on the ground, with a wingspan near ten meters. Hell Creek bones of its kind are fragmentary; the famous Quetzalcoatlus itself comes from Texas." },
  borealosuchus: { name:"Borealosuchus", plan:"croc", len:3.2, h:0.6, color:0x42543a, accent:0x2e3d2a, feature:"snout", speed:0.7, alarm:12, aquatic:true, call:"bellow", note:"Common Hell Creek crocodylian; basking and ambush stillness, like living relatives." },
  basilemys: { name:"Basilemys", plan:"turtle", len:1.5, h:0.6, color:0x6e6a42, accent:0xa8894e, feature:"shell", speed:0.35, alarm:8, call:"softgrunt", note:"Thick-shelled terrestrial tortoise-like turtle, ~1.5 m; slow riverbank presence." },
  alphadon: { name:"Alphadon", plan:"mammal", len:0.5, h:0.25, color:0x9a8a7a, accent:0xe8dcc8, feature:"ears", speed:1.8, alarm:10, flee:true, nocturnal:true, call:"chirp", note:"Opossum-like early mammal; nocturnal forest floor, findable after dark." },
  avisaurus: { name:"Avisaurus", plan:"bird", len:0.9, h:0.5, color:0x3e5a7a, accent:0xe0a83c, feature:"wings-small", speed:4.5, alarm:18, flock:true, call:"trill", note:"Early bird of the canopy, with a dawn chorus and dusk flocks, much like living birds." },
  gar: { name:"Gar", plan:"fish", len:1.2, h:0.3, color:0x4e6e5e, accent:0xc2c98a, feature:"snout-fish", speed:1.2, alarm:6, aquatic:true, call:null, note:"Armored river fish; surface rolls and jumps at dusk." },
};
const AGE_SCALE = { adult: 1, juvenile: 0.55, baby: 0.3 };
// Optional field tasks (Akito, Dec 28): goals to wander toward, never
// gates. No timers, no failure, no required order — the journal stamps
// each one when life in the valley happens to satisfy it.
export const FIELD_TASKS = [
  { id: "follow-tracks", title: "Follow fresh tracks", hint: "Three-toed prints lead northeast from where you start. Walk the sign." },
  { id: "photo-triceratops", title: "Photograph a Triceratops", hint: "Camera up, animal in the frame, big round shutter. Dawn grazing light is kind." },
  { id: "sketch-animal", title: "Sketch an animal", hint: "Get within a respectful distance and tap Sketch (E)." },
  { id: "identify-tree", title: "Identify a tree", hint: "Walk up to a tree and tap it. What kind is it?" },
  { id: "identify-flower", title: "Identify a flower", hint: "Tap a flower patch in a clearing and learn its name." },
  { id: "photo-golden", title: "Photograph an animal at dawn or dusk", hint: "Camp can rest you to first or last light. Any animal in frame counts." },
  { id: "find-nest", title: "Find the nesting levee", hint: "Egg mounds on sandy ground. Tread softly; tap Examine nest (E)." },
  { id: "photo-bird-fish", title: "Photograph a bird or a fish", hint: "Avisaurus in the canopy, gar rolling in the river at dusk." },
  { id: "rain-watch", title: "Watch an animal in the rain", hint: "Stay out when weather rolls in and keep an animal in sight." },
  { id: "hear-rex", title: "Hear the Tyrannosaurus", hint: "The deepest call in the valley, mostly toward dusk. Listen before you look." },
  { id: "find-rex", title: "Find the Tyrannosaurus", hint: "Only two in the whole valley. Follow the rumble and the footfalls." },
  { id: "photo-rex", title: "Photograph the Tyrannosaurus", hint: "In frame, shutter clicked, journal stamped. Then back away slowly." },
];
// T. rex posture (research): horizontal spine balanced over hips,
// head held up on an S-neck above hip height, stiff tail as
// counterbalance — never low/leaning. Juveniles gracile, longer legs.
// Plain-language intent for the approach label ("Edmontosaurus — drinking").
function behaviorWord(herd) {
  const st = herd.members?.find(m => m.age === "adult")?.state || "";
  if (herd.alarm > 0.45) return herd.sp?.predator ? "watching you" : "alert, facing you";
  return { drink: "drinking at the bank", "to-water": "coming down to drink",
    chew: herd.behavior === "drink" ? "drinking" : "grazing", scan: "looking around",
    step: "moving to fresh grazing", rest: herd.behavior === "rest" ? "sleeping 💤" : "resting", travel: "on the move",
    patrol: "patrolling", watch: "watching", stalk: "stalking", play: "young at play",
    nuzzle: "greeting each other", display: "displaying", soar: "soaring",
    bask: "basking", forage: "foraging" }[st] ||
    { graze: "grazing", drink: "drinking at the bank", rest: "sleeping 💤",
      "move-to": "heading to rest", patrol: "patrolling", soar: "soaring",
      roost: "roosting", bask: "basking", forage: "foraging", nest: "near the nest" }[herd.behavior] ||
    "going about its day";
}
// Per-species gait/rest character (stride Hz factor, leg swing, knee
// lift, body sway/pitch/bob, head bob, rest settle). Ponderous giants,
// high-stepping ostrich-mimic, lumbering ankylosaur, sprawling croc,
// bounding mammal — motion is species data, like the models.
const GAITS = {
  _default:      { stride: 2.4, swing: 0.34, knee: 0.7, sway: 0.030, pitch: 0.012, bob: 0.020, headBob: 0.020, settle: 0.05 },
  triceratops:   { stride: 1.9, swing: 0.30, knee: 0.55, sway: 0.034, pitch: 0.010, bob: 0.016, headBob: 0.016, settle: 0.07 },
  torosaurus:    { stride: 1.85, swing: 0.29, knee: 0.52, sway: 0.034, pitch: 0.010, bob: 0.016, headBob: 0.015, settle: 0.07 },
  leptoceratops: { stride: 3.4, swing: 0.42, knee: 0.85, sway: 0.026, pitch: 0.018, bob: 0.030, headBob: 0.030, settle: 0.04 },
  edmontosaurus: { stride: 1.8, swing: 0.32, knee: 0.60, sway: 0.032, pitch: 0.011, bob: 0.018, headBob: 0.022, settle: 0.06 },
  ankylosaurus:  { stride: 1.5, swing: 0.24, knee: 0.42, sway: 0.042, pitch: 0.008, bob: 0.010, headBob: 0.010, settle: 0.09 },
  pachycephalosaurus: { stride: 2.9, swing: 0.40, knee: 0.85, sway: 0.024, pitch: 0.020, bob: 0.034, headBob: 0.028, settle: 0.04 },
  thescelosaurus:{ stride: 3.6, swing: 0.46, knee: 0.95, sway: 0.022, pitch: 0.022, bob: 0.038, headBob: 0.032, settle: 0.035 },
  struthiomimus: { stride: 3.1, swing: 0.52, knee: 1.15, sway: 0.020, pitch: 0.014, bob: 0.042, headBob: 0.045, settle: 0.04 },
  anzu:          { stride: 2.8, swing: 0.42, knee: 0.95, sway: 0.026, pitch: 0.018, bob: 0.036, headBob: 0.055, settle: 0.04 },
  tyrannosaurus: { stride: 1.7, swing: 0.36, knee: 0.62, sway: 0.030, pitch: 0.016, bob: 0.026, headBob: 0.014, settle: 0.05 },
  dakotaraptor:  { stride: 2.7, swing: 0.44, knee: 0.95, sway: 0.024, pitch: 0.020, bob: 0.034, headBob: 0.026, settle: 0.04 },
  acheroraptor:  { stride: 3.8, swing: 0.48, knee: 1.05, sway: 0.020, pitch: 0.024, bob: 0.036, headBob: 0.034, settle: 0.03 },
  quetzalcoatlus:{ stride: 1.6, swing: 0.30, knee: 0.55, sway: 0.036, pitch: 0.012, bob: 0.018, headBob: 0.018, settle: 0.06 },
  borealosuchus: { stride: 1.6, swing: 0.30, knee: 0.50, sway: 0.062, pitch: 0.006, bob: 0.006, headBob: 0.008, settle: 0.10 },
  basilemys:     { stride: 1.8, swing: 0.26, knee: 0.45, sway: 0.040, pitch: 0.008, bob: 0.008, headBob: 0.020, settle: 0.08 },
  alphadon:      { stride: 4.4, swing: 0.50, knee: 1.0, sway: 0.018, pitch: 0.045, bob: 0.050, headBob: 0.030, settle: 0.03 },
  avisaurus:     { stride: 4.2, swing: 0.40, knee: 0.9, sway: 0.020, pitch: 0.030, bob: 0.045, headBob: 0.060, settle: 0.03 },
  gar:           { stride: 2.2, swing: 0, knee: 0, sway: 0.05, pitch: 0.01, bob: 0.01, headBob: 0, settle: 0 },
};

export class Engine {
  constructor({ canvas, world, hud = null, saveSystem = null, params = {} }) {
    this.world = world; this.hud = hud; this.saveSystem = saveSystem;
    this.plugins = {}; this.verbs = []; this.events = {};
    this.heightfield = new Heightfield(world);
    const speed = parseFloat(params.speed || "1") || 1;
    this.clock = new Clock({ dayLengthMinutes: world.dayLengthMinutes ?? 20,
      startTime: params.time != null ? parseFloat(params.time) : (world.startTime ?? 0.32), speed });

    // Quality tiers (Akito's Moto G Play XT2413V, Adreno 610, 4 GB:
    // white screen with audio running = GPU/context failure under a
    // DPR-2 MSAA framebuffer + ~30k always-drawn instances + shadow
    // pass). Low-end Android gets a readable world, not a white one:
    // capped pixel ratio, no MSAA, small shadows, thinner vegetation,
    // shorter fog. ?quality=low|med|high overrides; a watchdog steps
    // down further if frames still come back white.
    this.quality = this._detectQuality(params);
    const q = this.quality;
    // Desktop Safari (hc00017 still solid green, HUD+sound fine): plain
    // mode from the first frame — no custom shaders, no MSAA, opaque
    // canvas, preserveDrawingBuffer so frames composite reliably and
    // the watchdog can actually read pixels back on WebKit.
    this._safariPlain = q.reason === "safari-desktop";
    this.renderer = new THREE.WebGLRenderer({ canvas,
      antialias: q.tier === "high" && !this._safariPlain,
      alpha: false, stencil: false,
      preserveDrawingBuffer: this._safariPlain,
      powerPreference: this._safariPlain ? "default" : q.tier === "low" ? "low-power" : "high-performance",
      failIfMajorPerformanceCaveat: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, q.pixelRatio));
    this.renderer.setClearColor(0x87b5d9, 1); // never white, even if a shader dies
    this.renderer.shadowMap.enabled = q.shadows > 0 && !this._safariPlain;
    this.renderer.shadowMap.type = q.tier === "high" ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this._glInfo = this._probeGL();
    this._lastError = "";
    addEventListener("error", e => {
      this._lastError = String(e.message || e.error || "unknown error").slice(0, 160);
      if (this._safariPlain) this._safariDiag();
    });
    canvas.addEventListener("webglcontextlost", e => {
      e.preventDefault();
      this._glDiagnostic("Graphics context lost — the GPU ran out of room. " +
        "Reloading once at safer settings…");
      try {
        if (!sessionStorage.getItem("terra-gl-retry")) {
          sessionStorage.setItem("terra-gl-retry", "1");
          localStorage.setItem("terra-quality", "low");
          setTimeout(() => location.reload(), 900);
        }
      } catch {}
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xc4dcee, 180, q.fogFar);
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.1, q.tier === "low" ? 1800 : 4000);

    this.sun = new THREE.DirectionalLight(0xffffff, 2.6);
    this.sun.castShadow = !this._safariPlain;
    this.sun.shadow.mapSize.set(q.shadows || 512, q.shadows || 512);
    Object.assign(this.sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 1, far: 600 });
    this.sun.shadow.bias = -0.0006;
    this.scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xbfe0f2, 0x4a5a38, 0.85);
    this.scene.add(this.hemi);
    this.moon = new THREE.DirectionalLight(0x8fb4ff, 0);
    this.scene.add(this.moon);

    this.lampOn = false; this.caveDark = 0; this.inCave = false;
    this.baseWaterLevel = this.heightfield.waterLevel;
    this.weather = { state: "clear", t: 140 + Math.random() * 160, intensity: 0, cloud: 0, rise: 0, wash: 0 };
    this.fieldGuide = {}; this.camp = null; this.tasks = {}; this.journalNew = 0; this._toastQueue = [];
    this._buildSky(); this._buildTerrain(); this._buildWater(); this._buildVegetation(); this._buildHabitats(); this._buildCave(); this._buildPlayer(); this._initInventory(); this._buildFauna(); this._buildSmallLife(); this._buildFlowers(); this._buildWeather(); this._buildNestLife();
    this._visited = new Set(); this._discovered = new Set(); this._mapOpen = false;
    this.audio = new TerraAudio((state, muted) => this.hud?.setAudioState?.(state, muted));
    // Every gesture retries the unlock until the context is running —
    // Safari/PWA gives no single reliable chance, and iOS can suspend or
    // interrupt audio later (calls, backgrounding). Capture phase so the
    // unlock attempt happens inside the gesture, before click handlers.
    const startAudio = () => { if (!this.audio.running) this.audio.start(); };
    for (const ev of ["pointerdown", "touchend", "click", "keydown"])
      addEventListener(ev, startAudio, { capture: true, passive: true });
    addEventListener("pageshow", startAudio);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) startAudio(); });
    // Sound button: first tap ENABLES (never start-then-mute); once running
    // it toggles mute. Banner stays until running and unmuted.
    this.hud?.setMuteHandler?.(async () => {
      if (!this.audio.running || this.audio.muted) {
        this.audio.setMuted(false);
        await this.audio.start();
      } else this.audio.setMuted(true);
      return { state: this.audio.state, muted: this.audio.muted };
    }, this.audio.state, this.audio.muted);
    this.hud?.setAudioState?.(this.audio.state, this.audio.muted);
    this._input(canvas);
    this.resize(); addEventListener("resize", () => this.resize());
    addEventListener("pageshow", () => this.resize());
    addEventListener("orientationchange", () => setTimeout(() => this.resize(), 60));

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
      if (c.fieldGuide) this.fieldGuide = c.fieldGuide;
      if (c.tasks) this.tasks = c.tasks;
      if (c.journalNew) this.journalNew = c.journalNew;
      if (c.weather) Object.assign(this.weather, c.weather);
      if (c.camp) this._placeCamp(c.camp.x, c.camp.z, false);
    }
    this._syncTasksFromGuide(); this._syncJournalBadge();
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
      fieldGuide: this.fieldGuide || {}, tasks: this.tasks || {}, journalNew: this.journalNew || 0, weather: this.weather, camp: this.camp,
    }, plugins: {} });
    if (ok && this.hud) this.hud.flashSaved();
  }


  // --- Graphics quality / low-end Android robustness (hc00016) ---
  _detectQuality(params = {}) {
    const tiers = {
      low:  { tier: "low",  pixelRatio: 1.25, shadows: 512,  density: 0.32, fogFar: 900 },
      med:  { tier: "med",  pixelRatio: 1.5,  shadows: 1024, density: 0.6,  fogFar: 950 },
      high: { tier: "high", pixelRatio: 2,    shadows: 1024, density: 1,    fogFar: 1150 },
    };
    let want = params.quality;
    try { want = want || localStorage.getItem("terra-quality"); } catch {}
    if (tiers[want]) return { ...tiers[want], reason: "override" };
    const ua = navigator.userAgent || "";
    const android = /Android/i.test(ua);
    const mem = navigator.deviceMemory || 0;          // Chrome Android reports this
    const cores = navigator.hardwareConcurrency || 8;
    const coarse = matchMedia?.("(pointer: coarse)")?.matches;
    // Moto G Play class: Android + <=4 GB RAM or <=4 cores -> low.
    // Any other phone/tablet -> med. Desktop -> high.
    if (android && (mem > 0 && mem <= 4 || cores <= 4))
      return { ...tiers.low, reason: `android mem=${mem} cores=${cores}` };
    if (android || coarse) return { ...tiers.med, reason: android ? "android" : "touch" };
    // Desktop Safari (Akito's Mac, hc00016): solid green frame. It was
    // the only path getting high tier — MSAA antialias + DPR 2 + full
    // vegetation density on ANGLE/Metal. iPhone Safari at med renders
    // fine, so desktop Safari gets med too (no MSAA, DPR 1.5).
    if (/Safari/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua))
      return { ...tiers.med, reason: "safari-desktop" };
    return { ...tiers.high, reason: "desktop" };
  }
  _probeGL() {
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      return { renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown",
        version: gl.getParameter(gl.VERSION), maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE) };
    } catch { return { renderer: "unknown" }; }
  }
  _glDiagnostic(msg) {
    let el = document.getElementById("terra-gl-diagnostic");
    if (!el) {
      el = document.createElement("div"); el.id = "terra-gl-diagnostic";
      el.style.cssText = "position:fixed;inset:auto 12px 12px 12px;z-index:9999;background:rgba(20,26,18,.94);" +
        "color:#f3ecd9;border:1px solid #e8b34b;border-radius:14px;padding:14px 16px;font:600 15px/1.5 system-ui";
      document.body.appendChild(el);
    }
    el.textContent = msg + ` (quality: ${this.quality?.tier}, GPU: ${this._glInfo?.renderer || "?"})`;
    el.hidden = false;
  }
  // White-frame watchdog: sample the framebuffer right after render.
  // Three near-white frames in a row = shader/context failure on this
  // GPU: step down (pixel ratio, shadows, custom shaders) and say so,
  // instead of leaving a silent white screen with sound.
  _glWatchdog() {
    if (this._glOk) return;
    this._glFrames = (this._glFrames || 0) + 1;
    if (this._glFrames < 3 || this._glFrames % 3) return;
    try {
      const gl = this.renderer.getContext();
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const px = new Uint8Array(4); let white = 0, n = 0; const pts = [];
      for (const [fx, fy] of [[0.5,0.5],[0.25,0.6],[0.75,0.6],[0.5,0.3],[0.5,0.8]]) {
        gl.readPixels(Math.floor(w*fx), Math.floor(h*fy), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        n++; pts.push([px[0], px[1], px[2]]);
        if (px[0] > 242 && px[1] > 242 && px[2] > 242) white++;
      }
      // Solid-color frame (desktop Safari green screen, hc00016): every
      // sample near-identical = nothing real drew. All-zero samples mean
      // the buffer was already cleared (Safari) — not evidence, ignore.
      const allZero = pts.every(p => p[0] + p[1] + p[2] === 0);
      const solid = (allZero && this._safariPlain) ||
        (pts.some(p => p[0] + p[1] + p[2] > 0) &&
        pts.every(p => Math.abs(p[0]-pts[0][0]) < 6 && Math.abs(p[1]-pts[0][1]) < 6 &&
                       Math.abs(p[2]-pts[0][2]) < 6));
      this._glSample = { white, n, solid };
      if (white < n && !solid) { this._glOk = true; return; } // a real frame rendered
      this._glWhite = (this._glWhite || 0) + 1;
      if (this._glWhite >= 3) this._glStepDown();
    } catch { this._glOk = true; }
  }
  _glStepDown() {
    this._glWhite = 0; this._glFrames = 0;
    const step = (this._glStep = (this._glStep || 0) + 1);
    try { localStorage.setItem("terra-quality", "low"); } catch {}
    if (step === 1) {
      this.renderer.setPixelRatio(1); this.resize();
      this.renderer.shadowMap.enabled = false; this.sun.castShadow = false;
      this.scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
      this._glDiagnostic("The world was not drawing on this GPU, so graphics were simplified (lower resolution, shadows off).");
    } else if (step === 2) {
      // Replace custom shaders with plain materials; drop wind sway.
      if (this.sky) this.sky.material = new THREE.MeshBasicMaterial({ color: 0x6fa8d8, side: THREE.BackSide, fog: false });
      if (this.waterMesh) this.waterMesh.material = new THREE.MeshBasicMaterial({ color: 0x2e6f8e, transparent: true, opacity: 0.8 });
      this.scene.traverse(o => { if (o.material?.onBeforeCompile) {
        o.material.onBeforeCompile = () => {}; o.material.customProgramCacheKey = () => "plain";
        o.material.needsUpdate = true; } });
      this._glDiagnostic("Still not drawing — custom shaders replaced with plain materials.");
    } else {
      this._glOk = true;
      this._glDiagnostic("Graphics are blocked on this device/browser. Sound and controls still work; " +
        "try closing other tabs, updating Chrome, or adding ?quality=low to the address.");
    }
  }

  _safariDiag() {
    try {
      let el = document.getElementById("terra-safari-diag");
      if (!el) {
        el = document.createElement("div"); el.id = "terra-safari-diag";
        el.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:9998;max-width:92vw;" +
          "background:rgba(20,26,18,.92);color:#f3ecd9;border:1px solid #e8b34b;border-radius:10px;" +
          "padding:8px 11px;font:600 12px/1.45 ui-monospace,monospace;pointer-events:none";
        document.body.appendChild(el);
      }
      const gl = this.renderer.getContext(), c = this.renderer.domElement;
      el.textContent = `hc18 safari-plain tier=${this.quality.tier} buffer=${gl.drawingBufferWidth}x${gl.drawingBufferHeight}` +
        ` css=${c.clientWidth}x${c.clientHeight} dpr=${devicePixelRatio}` +
        ` frames=${this._frames || 0} calls=${this.renderer.info.render.calls}` +
        ` gl=${this._glInfo?.version || "?"} gpu=${this._glInfo?.renderer || "?"}` +
        (this._lastError ? ` err=${this._lastError}` : "");
    } catch {}
  }
  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  _buildSky() {
    const geo = new THREE.SphereGeometry(2600, 24, 14);
    if (this._safariPlain) {
      this.skyMat = new THREE.MeshBasicMaterial({ color: 0x6fa8d8, side: THREE.BackSide, fog: false });
      this.sky = new THREE.Mesh(geo, this.skyMat); this.scene.add(this.sky);
    } else this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(0x3f83d6) }, hor: { value: new THREE.Color(0xbfe0f2) } },
      vertexShader: "varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: `varying vec3 vP; uniform vec3 top; uniform vec3 hor;
        void main(){ float t=pow(clamp(normalize(vP).y,0.0,1.0),0.55);
        gl_FragColor=vec4(mix(hor,top,t),1.0); }`,
    });
    if (!this._safariPlain) { this.sky = new THREE.Mesh(geo, this.skyMat); this.scene.add(this.sky); }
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
    // Occasional subtle shooting star: gradient trail, night only.
    { const N = 26, pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) { const f = 1 - i / (N - 1);
        col.set([f, f * 0.96, f * 0.88], i * 3); }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      this.meteorMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true,
        opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      this.meteor = new THREE.Line(g, this.meteorMat);
      this.meteor.frustumCulled = false; this.meteor.visible = false;
      this.scene.add(this.meteor);
      this._meteor = null; this._meteorT = 14 + Math.random() * 22;
    }
    this.sunBall = new THREE.Mesh(new THREE.SphereGeometry(46, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xffe9b0, fog: false }));
    this.moonBall = new THREE.Mesh(new THREE.SphereGeometry(30, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xe8eef7, fog: false }));
    this.scene.add(this.sunBall, this.moonBall);
  }

  triggerShootingStar() {
    const az = Math.random() * Math.PI * 2, el = 0.5 + Math.random() * 0.45;
    const dir = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
    // Tangent velocity, mostly sideways and slightly down.
    const side = new THREE.Vector3(-Math.sin(az), 0, Math.cos(az)).multiplyScalar(Math.random() < 0.5 ? -1 : 1);
    const vel = side.multiplyScalar(0.34 + Math.random() * 0.16); vel.y = -(0.10 + Math.random() * 0.08);
    this._meteor = { dir, vel, t: 0, dur: 0.9 + Math.random() * 0.5 };
  }
  _updateMeteor(starOpacity, dark) {
    const dt = Math.min(0.05, this._frameDt || 0.016);
    if (!this._meteor) {
      this.meteor.visible = false; this.meteorMat.opacity = 0;
      if (starOpacity > 0.55 && dark < 0.2) {
        this._meteorT -= dt;
        if (this._meteorT <= 0) { this.triggerShootingStar(); this._meteorT = 18 + Math.random() * 30; }
      }
      return;
    }
    const m = this._meteor; m.t += dt;
    if (m.t >= m.dur || starOpacity < 0.25 || dark > 0.4) { this._meteor = null; this.meteor.visible = false; return; }
    const head = m.dir.clone().addScaledVector(m.vel, m.t).normalize();
    const pos = this.meteor.geometry.attributes.position, c = this.camera.position;
    for (let i = 0; i < pos.count; i++) {
      const back = i / (pos.count - 1) * 0.16; // trail length in radians-ish
      const d = head.clone().addScaledVector(m.vel, -back).normalize();
      pos.setXYZ(i, c.x + d.x * 2350, c.y + d.y * 2350, c.z + d.z * 2350);
    }
    pos.needsUpdate = true;
    const fade = Math.sin(Math.PI * Math.min(1, m.t / m.dur));
    this.meteorMat.opacity = 0.55 * fade * starOpacity;
    this.meteor.visible = true;
  }

  // --- Weather: clear -> overcast -> rain -> clearing. Rain washes track
  // sign out and the river rises, then recedes. Lean: one Points cloud.
  _buildWeather() {
    const N = 420, pos = new Float32Array(N * 6);
    for (let i = 0; i < N; i++) { const x=(hash2(i,501)-0.5)*80, y=hash2(i,502)*40, z=(hash2(i,503)-0.5)*80;
      pos.set([x,y,z, x+0.12,y+1.15,z], i*6); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.rainMat = new THREE.LineBasicMaterial({ color: 0xcfe2f2, transparent: true,
      opacity: 0, depthWrite: false });
    this.rain = new THREE.LineSegments(g, this.rainMat);
    this.rain.frustumCulled = false; this.rain.visible = false;
    this.scene.add(this.rain);
    // Lightning bolt: jagged additive line, repositioned per strike.
    const boltPos = new Float32Array(9 * 3);
    const bg = new THREE.BufferGeometry();
    bg.setAttribute("position", new THREE.BufferAttribute(boltPos, 3));
    this.boltMat = new THREE.LineBasicMaterial({ color: 0xeaf2ff, transparent: true,
      opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    this.bolt = new THREE.Line(bg, this.boltMat);
    this.bolt.frustumCulled = false; this.bolt.visible = false;
    this.scene.add(this.bolt);
    // Soft round sprite texture for fog banks / haze / gust motes.
    const cv = document.createElement("canvas"); cv.width = cv.height = 128;
    const cx2 = cv.getContext("2d");
    const grad = cx2.createRadialGradient(64, 64, 4, 64, 64, 64);
    grad.addColorStop(0, "rgba(255,255,255,0.85)"); grad.addColorStop(1, "rgba(255,255,255,0)");
    cx2.fillStyle = grad; cx2.fillRect(0, 0, 128, 128);
    const softTex = new THREE.CanvasTexture(cv);
    // Morning river fog: low banks hugging river + lakes, drift with gusts.
    this.fogBanks = [];
    const wl = this.baseWaterLevel ?? this.world.waterLevel ?? 2.2;
    for (let i = 0; i < 20; i++) {
      const z = -1050 + i * 110 + hash2(i, 601) * 60;
      const x = riverCenterX(z, this.world) + (hash2(i, 603) - 0.5) * 70;
      const m = new THREE.SpriteMaterial({ map: softTex, color: 0xe8eef0, transparent: true,
        opacity: 0, depthWrite: false });
      const sp = new THREE.Sprite(m);
      sp.position.set(x, wl + 2.2 + hash2(i, 605) * 2.5, z);
      sp.scale.set(90 + hash2(i, 607) * 80, 9 + hash2(i, 609) * 7, 1);
      sp.visible = false; this.scene.add(sp);
      this.fogBanks.push({ sp, x, z, ph: hash2(i, 611) * 6.28 });
    }
    for (const l of this.world.lakes || []) for (let i = 0; i < 3; i++) {
      const m = new THREE.SpriteMaterial({ map: softTex, color: 0xe8eef0, transparent: true,
        opacity: 0, depthWrite: false });
      const sp = new THREE.Sprite(m);
      const x = l.x + (hash2(i, l.x | 0, 613) - 0.5) * l.radius, z = l.z + (hash2(i, l.z | 0, 617) - 0.5) * l.radius;
      sp.position.set(x, wl + 2.5, z); sp.scale.set(l.radius * 1.1, 11, 1);
      sp.visible = false; this.scene.add(sp);
      this.fogBanks.push({ sp, x, z, ph: i * 2.1 });
    }
    // Heat haze: warm shimmering sheets over open ground at midday.
    this.hazeSheets = [];
    for (let i = 0; i < 14; i++) {
      const x = (hash2(i, 621) - 0.5) * 1800, z = (hash2(i, 623) - 0.5) * 1800;
      const h = this.heightfield.heightAt(x, z);
      if (h < wl + 1 || h > 22 || this.heightfield.forestDensityAt(x, z) > 0.45) continue;
      const m = new THREE.SpriteMaterial({ map: softTex, color: 0xf2e4c4, transparent: true,
        opacity: 0, depthWrite: false });
      const sp = new THREE.Sprite(m);
      sp.position.set(x, h + 2.6, z); sp.scale.set(120, 7, 1);
      sp.visible = false; this.scene.add(sp);
      this.hazeSheets.push({ sp, x, z, ph: hash2(i, 625) * 6.28 });
    }
    // Gust motes: drifting seeds/dust that make wind visible.
    const MN = 130, mpos = new Float32Array(MN * 3);
    for (let i = 0; i < MN; i++) mpos.set([(hash2(i, 631) - 0.5) * 90, hash2(i, 633) * 14, (hash2(i, 635) - 0.5) * 90], i * 3);
    const mg = new THREE.BufferGeometry();
    mg.setAttribute("position", new THREE.BufferAttribute(mpos, 3));
    this.moteMat = new THREE.PointsMaterial({ map: softTex, color: 0xf0e8d0, size: 0.55,
      transparent: true, opacity: 0, depthWrite: false });
    this.motes = new THREE.Points(mg, this.moteMat);
    this.motes.frustumCulled = false; this.motes.visible = false;
    this.scene.add(this.motes);
    const w = this.weather;
    w.storm = false; w.flash = 0; w.flashT = 6; w.gust = 0.25; w.riverFog = 0; w.haze = 0; w._wt = 0;
  }
  setWeather(state, storm = null) { // debug / rest simulation
    const w = this.weather; w.state = state;
    if (storm != null) w.storm = !!storm;
    if (state !== "rain") w.storm = false;
    w.t = state === "rain" ? (w.storm ? 120 : 95) : state === "overcast" ? 42 : state === "clearing" ? 38 : 180;
  }
  _updateWeather(dt) {
    const w = this.weather; w.t -= dt;
    if (w.t <= 0) {
      if (w.state === "clear") { this.setWeather("overcast");
        this._verbMsg = "Clouds are building over the valley — rain may be coming"; this._verbMsgT = 4; }
      else if (w.state === "overcast") {
        const storm = Math.random() < 0.45;
        this.setWeather("rain", storm);
        this._verbMsg = storm
          ? "Thunderstorm. Lightning over the valley — track sign will wash out and the river will rise"
          : "Rain. Track sign will wash out and the river will rise — crossings get deeper";
        this._verbMsgT = 5; }
      else if (w.state === "rain") { this.setWeather("clearing");
        this._verbMsg = "The rain is easing. The river is still high; fresh tracks will show in the mud"; this._verbMsgT = 5; }
      else { this.setWeather("clear"); w.t = 170 + Math.random() * 220; }
    }
    const targetI = w.state === "rain" ? (w.storm ? 1.35 : 1) : w.state === "clearing" ? 0.25 : 0;
    const targetC = w.state === "clear" ? 0 : w.state === "clearing" ? 0.35 : 1;
    w.intensity = lerp(w.intensity, targetI, Math.min(1, dt * 0.25));
    w.cloud = lerp(w.cloud, targetC, Math.min(1, dt * 0.18));
    // River rises with sustained rain, recedes after; tracks wash out,
    // then fresh sign gradually reappears in clear weather.
    w.rise = THREE.MathUtils.clamp(w.rise + (w.intensity * 0.005 - (1 - w.intensity) * 0.0022) * dt, 0, 0.55);
    w.wash = THREE.MathUtils.clamp(w.wash + (w.intensity * 0.007 - (1 - w.intensity) * 0.0018) * dt, 0, 1);
    this.heightfield.waterLevel = this.baseWaterLevel + w.rise;
    if (this.waterMesh) this.waterMesh.position.y = this.heightfield.waterLevel;
    if (this.trackMat) this.trackMat.opacity = 0.48 * (1 - w.wash * 0.78);
    // Wind gusts: slow swells + storm drive. Visible in motes, rain
    // slant, fog drift; audible in the wind bed (audio.update gust).
    w._wt = (w._wt || 0) + dt;
    const gustBase = w.storm ? 0.85 : w.state === "rain" ? 0.5 : w.state === "overcast" ? 0.38 : 0.22;
    const gustTarget = Math.max(0.08, gustBase + Math.sin(w._wt * 0.21) * 0.22 + Math.sin(w._wt * 0.073 + 1.7) * 0.18);
    w.gust = lerp(w.gust ?? 0.25, gustTarget, Math.min(1, dt * 0.5));
    if (this._windUniforms) {
      this._windUniforms.uWindTime.value = w._wt;
      this._windUniforms.uWindGust.value = w.gust;
    }
    // Morning river fog: dawn/morning, calm and not raining, strongest
    // near water. Burns off toward noon.
    const phase = this.clock.phase;
    const fogTarget = (phase === "dawn" ? 1 : phase === "morning" ? 0.65 : 0)
      * (w.state === "rain" ? 0.15 : 1) * Math.max(0.25, 1 - w.gust * 0.8);
    w.riverFog = lerp(w.riverFog || 0, fogTarget, Math.min(1, dt * 0.08));
    // Heat haze: clear midday/afternoon over open ground.
    const hazeTarget = (phase === "noon" || phase === "afternoon") && w.state === "clear" ? 1 : 0;
    w.haze = lerp(w.haze || 0, hazeTarget, Math.min(1, dt * 0.05));
    if (this.fogBanks) for (const b of this.fogBanks) {
      const d = Math.hypot(b.x - this.player.pos.x, b.z - this.player.pos.z);
      const o = w.riverFog * 0.34 * Math.max(0, 1 - d / 520);
      b.sp.visible = o > 0.01; b.sp.material.opacity = o;
      if (b.sp.visible) b.sp.position.x = b.x + Math.sin(w._wt * 0.05 + b.ph) * 9 + w.gust * 14 * Math.sin(w._wt * 0.11 + b.ph);
    }
    if (this.hazeSheets) for (const s2 of this.hazeSheets) {
      const d = Math.hypot(s2.x - this.player.pos.x, s2.z - this.player.pos.z);
      const shimmer = 0.75 + Math.sin(w._wt * 2.6 + s2.ph) * 0.25;
      const o = w.haze * 0.16 * shimmer * Math.max(0, 1 - d / 460);
      s2.sp.visible = o > 0.008; s2.sp.material.opacity = o;
      if (s2.sp.visible) s2.sp.scale.y = 6.4 + Math.sin(w._wt * 3.1 + s2.ph) * 1.1;
    }
    if (this.motes) {
      const showM = w.gust > 0.3 && (this.caveDark || 0) < 0.4;
      this.motes.visible = showM;
      this.moteMat.opacity = Math.min(0.5, (w.gust - 0.25) * 0.8);
      if (showM) {
        const c = this.camera.position, pos = this.motes.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          let x = pos.getX(i) + dt * (3 + w.gust * 16), y = pos.getY(i) + Math.sin(w._wt * 2 + i) * dt * 1.4;
          if (x > 48) x -= 96; if (y < 0.2) y = 0.2; if (y > 16) y = 16;
          pos.setX(i, x); pos.setY(i, y);
        }
        pos.needsUpdate = true;
        this.motes.position.set(c.x, Math.max(1, c.y - 6), c.z);
      }
    }
    // Lightning: flicker flash + bolt, thunder delayed by distance.
    w.flash = Math.max(0, (w.flash || 0) - dt * 5.5);
    if (w.storm && w.intensity > 0.45) {
      w.flashT = (w.flashT ?? 6) - dt;
      if (w.flashT <= 0) {
        w.flashT = 3.5 + Math.random() * 8;
        w.flash = 1;
        const ang = Math.random() * Math.PI * 2, dist = 260 + Math.random() * 480;
        const bx = this.player.pos.x + Math.cos(ang) * dist, bz = this.player.pos.z + Math.sin(ang) * dist;
        const topY = 150 + Math.random() * 60, groundY = this.heightfield.heightAt(bx, bz);
        const pos = this.bolt.geometry.attributes.position;
        let ox = 0;
        for (let i = 0; i < 9; i++) {
          const f = i / 8; ox += (Math.random() - 0.5) * 22 * (i > 0 && i < 8 ? 1 : 0.2);
          pos.setXYZ(i, bx + ox, topY + (groundY - topY) * f, bz + (Math.random() - 0.5) * 10);
        }
        pos.needsUpdate = true;
        this.audio.thunder?.(0.35 + dist / 340, Math.max(0.25, 1 - dist / 900));
      }
    }
    if (this.bolt) {
      this.bolt.visible = w.flash > 0.04;
      this.boltMat.opacity = Math.min(1, w.flash * 1.4) * (0.65 + Math.random() * 0.35);
    }
    if (this.rain) {
      const show = w.intensity > 0.03 && (this.caveDark || 0) < 0.4;
      this.rain.visible = show; this.rainMat.opacity = Math.min(0.6, 0.42 * w.intensity);
      if (show) {
        const c = this.camera.position, pos = this.rain.geometry.attributes.position;
        for (let i = 0; i < pos.count; i += 2) {
          let y = pos.getY(i) - dt * (24 + (i % 7) * 2.0);
          if (y < 0) y += 40;
          pos.setY(i, y); pos.setY(i + 1, y + 1.15); pos.setX(i + 1, pos.getX(i) + 0.12 + (w.gust || 0) * 0.85);
        }
        pos.needsUpdate = true;
        this.rain.position.set(c.x, c.y - 4, c.z);
      }
    }
  }
  // --- Field guide completion: seen / sketched / photographed per species.
  _markGuide(species, kind) {
    if (!species || !SPECIES[species]) return false;
    const e = this.fieldGuide[species] ||= {};
    if (e[kind]) return false;
    e[kind] = this.clock.day;
    if (!this.hud?.journalOpen?.()) { this.journalNew = (this.journalNew || 0) + 1; this._syncJournalBadge(); }
    if (species === "tyrannosaurus" && kind === "seen") this._completeTask("find-rex");
    if (kind !== "seen") this.save();
    return true;
  }
  // --- Field tasks: optional goals, stamped in the journal. ---
  _completeTask(id, quiet = false) {
    const t = FIELD_TASKS.find(x => x.id === id);
    if (!t || this.tasks[id]) return false;
    this.tasks[id] = this.clock.day;
    if (!this.hud?.journalOpen?.()) { this.journalNew = (this.journalNew || 0) + 1; this._syncJournalBadge(); }
    if (!quiet) this._toast(`✓ Field task complete: ${t.title} — stamped in your journal`);
    this.save();
    return true;
  }
  _toast(msg) {
    if ((this._verbMsgT || 0) > 0) { this._toastQueue.push(msg); return; }
    this._verbMsg = msg; this._verbMsgT = 5;
  }
  _syncJournalBadge() { this.hud?.setJournalBadge?.(this.journalNew || 0); }
  // Credit tasks an existing save already earned, silently.
  _syncTasksFromGuide() {
    const g = this.fieldGuide || {}, day = this.clock.day;
    if (g.triceratops?.photographed && !this.tasks["photo-triceratops"]) this.tasks["photo-triceratops"] = g.triceratops.photographed;
    if (Object.values(g).some(e => e.sketched) && !this.tasks["sketch-animal"]) this.tasks["sketch-animal"] = day;
    if ((g.avisaurus?.photographed || g.gar?.photographed) && !this.tasks["photo-bird-fish"]) this.tasks["photo-bird-fish"] = day;
    if (g.tyrannosaurus?.seen && !this.tasks["find-rex"]) this.tasks["find-rex"] = g.tyrannosaurus.seen;
    if (g.tyrannosaurus?.photographed && !this.tasks["photo-rex"]) this.tasks["photo-rex"] = g.tyrannosaurus.photographed;
  }
  fieldTaskData() {
    const list = FIELD_TASKS.map(t => ({ ...t, doneDay: this.tasks[t.id] || null }));
    return { list, done: list.filter(t => t.doneDay).length,
      suggested: list.find(t => !t.doneDay) || null };
  }
  journalHomeData() {
    const guide = this.fieldGuideData(), recent = [];
    for (const g of guide) {
      if (g.photographed) recent.push({ day: g.photographed, text: `Photographed ${g.name}` });
      if (g.sketched) recent.push({ day: g.sketched, text: `Sketched ${g.name}` });
      if (g.seen) recent.push({ day: g.seen, text: `First saw ${g.name}` });
    }
    recent.sort((a, b) => b.day - a.day);
    return { tasks: this.fieldTaskData(), recent: recent.slice(0, 5),
      seen: guide.filter(g => g.seen).length, total: guide.length,
      sketched: guide.filter(g => g.sketched).length,
      photographed: guide.filter(g => g.photographed).length,
      places: this._discovered?.size || 0, day: this.clock.day, phase: this.clock.phase };
  }
  fieldGuideData() {
    return Object.entries(SPECIES).map(([id, sp]) => ({
      id, name: sp.name, note: sp.note, ...(this.fieldGuide[id] || {}) }));
  }
  // --- Camp / rest until dawn or dusk.
  _placeCamp(x, z, announce = true) {
    this.camp = { x: Math.round(x), z: Math.round(z) };
    if (!this.campGroup) {
      const g = new THREE.Group();
      const canvas = new THREE.MeshStandardMaterial({ color: 0x9c8a62, roughness: 1, flatShading: true });
      const tent = new THREE.Mesh(new THREE.ConeGeometry(1.7, 1.6, 4), canvas);
      tent.position.y = 0.8; tent.rotation.y = Math.PI / 4; tent.castShadow = true; g.add(tent);
      const logMat = new THREE.MeshStandardMaterial({ color: 0x5d4630, roughness: 1, flatShading: true });
      for (let i = 0; i < 5; i++) { const log = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.9, 6), logMat);
        const a = i / 5 * Math.PI * 2;
        log.position.set(Math.cos(a) * 0.35, 0.12, 2.4 + Math.sin(a) * 0.35);
        log.rotation.set(Math.PI / 2, 0, a); g.add(log); }
      this.campFire = new THREE.PointLight(0xff9a4c, 14, 17, 1.8);
      this.campFire.position.set(0, 0.7, 2.4); g.add(this.campFire);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.85, 7),
        new THREE.MeshBasicMaterial({ color: 0xffb45c }));
      flame.position.set(0, 0.5, 2.4); g.add(flame); this.campFlame = flame;
      this.campGroup = g; this.scene.add(g);
    }
    this.campGroup.position.set(x + 3.2, this.heightfield.heightAt(x + 3.2, z + 1.5), z + 1.5);
    if (announce) { this._verbMsg = "Camp pitched — tent and fire ring. Rest until dawn or dusk from the Camp kit"; this._verbMsgT = 4; }
  }
  openCamp() {
    const p = this.player;
    if (p.water !== "dry" || this.inCave) {
      this._verbMsg = "You need dry, open ground to make camp"; this._verbMsgT = 3.5; return;
    }
    const n = this._nearestHerd();
    if (n && n.herd.sp?.predator && n.d < 70) {
      this._verbMsg = "Too close to a predator to sleep here — move away first"; this._verbMsgT = 3.5; return;
    }
    this._placeCamp(p.pos.x, p.pos.z);
    this.closeAllViews("camp");
    this.hud?.showCamp?.(when => this.restUntil(when));
    this.save();
  }
  restUntil(when) {
    const target = when === "dusk" ? 17.8 / 24 : 5.6 / 24;
    let delta = target - this.clock.time; if (delta <= 0.01) delta += 1;
    const seconds = delta * this.clock.dayLengthSeconds;
    this.clock.update(seconds);
    // Weather and herds live through the hours you slept.
    for (let t = 0; t < seconds; t += 5) this._updateWeather(5);
    for (const herd of this.herds || []) {
      const plan = herd.home[this.clock.phase === "dusk" ? "rest" : "graze"] || herd.home.graze;
      herd.center.set(plan[0], 0, plan[1]);
      herd.members.forEach((m, i) => {
        m.pos.set(plan[0] + Math.sin(m.slot) * m.ring, 0, plan[1] + Math.cos(m.slot) * m.ring);
      });
    }
    this._verbMsg = when === "dusk"
      ? `You rest at camp and wake at dusk, Day ${this.clock.day}. The valley is stirring for the night`
      : `You sleep at camp and wake at dawn, Day ${this.clock.day}. Tracks, calls, and herds have moved on`;
    this._verbMsgT = 6;
    this.save();
  }
  // --- Nest season: 7-day cycle. Eggs -> hatching -> young growing.
  _buildNestLife() {
    const hab = (this.world.habitats || []).find(h => h.kind === "nesting");
    this._hatchlings = [];
    if (!hab) return;
    const kinds = ["triceratops", "thescelosaurus", "leptoceratops", "triceratops", "thescelosaurus", "leptoceratops"];
    kinds.forEach((sp, i) => {
      const model = sp === "triceratops" ? this._triceratopsModel("baby", 900 + i)
        : this._animalModel(sp, "baby", 900 + i);
      this.scene.add(model.group);
      const hx = hab.x + (hash2(i,601)-0.5)*22, hz = hab.z + (hash2(i,602)-0.5)*22;
      this._hatchlings.push({ ...model, sp, cx: hx, cz: hz, ph: i * 1.37,
        x: hx, z: hz, tx: hx, tz: hz, heading: hash2(i,603) * Math.PI * 2,
        state: "pause", t: hash2(i,604) * 4, phase: 0, speed: 0 });
    });
  }
  _nestSeasonText() {
    const d = ((this.clock.day - 1) % 7) + 1;
    return d <= 2 ? "Egg mounds, still warm from the sun. Hatching is a few days off — you back away quietly"
      : d <= 4 ? "Cracked shells and hatchlings at the mounds — stay low, stay back, watch"
      : "The young are up and growing, ranging wider from the mounds each day";
  }
  _updateNestSeason(dt) {
    const d = ((this.clock.day - 1) % 7) + 1, prog = (d - 1) / 6;
    for (const egg of this._nestEggs || []) {
      egg.visible = d <= 4;
      const s = d <= 2 ? 1 : 0.72; egg.scale.set(s, 1.25 * s, s);
    }
    for (const h of this._hatchlings || []) {
      h.group.visible = d >= 3;
      if (!h.group.visible) continue;
      // Purposeful baby wander (Akito: backwards, aimless at the mounds):
      // pick a spot near the nest, walk to it FACING the direction of
      // travel (model front is -Z, so heading = atan2(-vx,-vz)), pause
      // and peck, then choose the next spot. No Lissajous drift.
      const wander = 2.5 + prog * 9;
      h.t -= dt;
      if (h.state === "pause") {
        h.speed = Math.max(0, h.speed - dt * 1.2);
        if (h.t <= 0) {
          const a = Math.random() * Math.PI * 2, r = wander * (0.3 + Math.random() * 0.7);
          h.tx = h.cx + Math.cos(a) * r; h.tz = h.cz + Math.sin(a) * r;
          h.state = "walk"; h.t = 14;
        }
      } else {
        const dx = h.tx - h.x, dz = h.tz - h.z, dist = Math.hypot(dx, dz);
        if (dist < 0.35 || h.t <= 0) { h.state = "pause"; h.t = 2.5 + Math.random() * 5; }
        else {
          const desired = Math.atan2(-dx, -dz);
          let dh = Math.atan2(Math.sin(desired - h.heading), Math.cos(desired - h.heading));
          h.heading += Math.max(-1.6 * dt, Math.min(1.6 * dt, dh)); // turn, then walk
          const align = Math.max(0, Math.cos(dh));
          h.speed = Math.min(0.55 + prog * 0.35, h.speed + dt * 0.8) * (0.25 + 0.75 * align);
          h.x += -Math.sin(h.heading) * h.speed * dt;
          h.z += -Math.cos(h.heading) * h.speed * dt;
        }
      }
      h.phase += h.speed * dt * 7;
      const swing = Math.min(1, h.speed / 0.4) * 0.5;
      (h.legs || []).forEach((leg, li) => {
        leg.hip.rotation.x = Math.sin(h.phase + (li % 2) * Math.PI) * swing;
        leg.knee.rotation.x = Math.max(0, -Math.cos(h.phase + (li % 2) * Math.PI)) * swing * 0.7;
      });
      if (h.neck) h.neck.rotation.x = h.state === "pause"
        ? -0.35 + Math.sin(performance.now() / 1000 * 2.2 + h.ph) * 0.16 : -0.08; // pecking
      if (h.tail) h.tail.rotation.y = Math.sin(performance.now() / 1000 * 1.8 + h.ph) * 0.18;
      h.group.position.set(h.x, this.heightfield.heightAt(h.x, h.z), h.z);
      h.group.rotation.y = h.heading;
      h.group.scale.setScalar(h.scale * (0.55 + prog * 0.85));
    }
    if (this.campFire) {
      const night = ["dusk", "night", "dawn"].includes(this.clock.phase);
      this.campFire.intensity = night ? 13 + Math.sin(t * 9.1) * 2.2 : 5;
      if (this.campFlame) this.campFlame.scale.y = 1 + Math.sin(t * 11.3) * 0.16;
    }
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
    this.waterMat = this._safariPlain
      ? new THREE.MeshBasicMaterial({ color: 0x2e6f8e, transparent: true, opacity: 0.8 })
      : new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { t: { value: 0 }, color: { value: new THREE.Color(0x2e6f8e) }, opacity: { value: 0.78 } },
      vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: `varying vec2 vUv; uniform float t; uniform vec3 color; uniform float opacity;
        void main(){ float w=sin(vUv.x*900.0+t*1.4)*sin(vUv.y*760.0-t*1.1);
        float sparkle=smoothstep(0.86,1.0,w)*0.35;
        gl_FragColor=vec4(color+sparkle,opacity); }`,
    });
    const water = this.waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), this.waterMat);
    water.rotation.x = -Math.PI / 2; water.position.y = this.heightfield.waterLevel;
    this.scene.add(water);
  }

  // Vertex-shader wind sway for instanced foliage: phase from instance
  // position, amplitude grows with local height and gust strength.
  _windSway(mat, amp) {
    if (this._safariPlain) return mat; // no shader injection on desktop Safari
    if (!this._windUniforms) this._windUniforms = {
      uWindTime: { value: 0 }, uWindGust: { value: 0.25 } };
    const uniforms = this._windUniforms;
    mat.onBeforeCompile = shader => {
      shader.uniforms.uWindTime = uniforms.uWindTime;
      shader.uniforms.uWindGust = uniforms.uWindGust;
      shader.vertexShader = "uniform float uWindTime;\nuniform float uWindGust;\n" +
        shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
          #ifdef USE_INSTANCING
            float wPhase = instanceMatrix[3][0] * 0.35 + instanceMatrix[3][2] * 0.27;
          #else
            float wPhase = 0.0;
          #endif
          float wH = 0.35 + max(0.0, position.y) * 0.38;
          float wSway = sin(uWindTime * 1.7 + wPhase) * ${amp.toFixed(3)} * (0.25 + uWindGust) * wH;
          transformed.x += wSway;
          transformed.z += wSway * 0.55 * cos(uWindTime * 1.13 + wPhase);
          transformed.y -= abs(wSway) * 0.18;`);
    };
    mat.customProgramCacheKey = () => "wind" + amp;
    return mat;
  }
  _buildVegetation() {
    // Clustered placement (Dec 28 build-out): density fields, not uniform
    // scatter — dense forest stands with understory, open meadow/prairie,
    // riparian corridors along every water body, sparse badlands.
    // accept() may return a probability 0..1.
    const hf = this.heightfield, dummy = new THREE.Object3D(), col = new THREE.Color();
    const dens = Math.min(2.2, (hf.size / 2048) ** 2 * 0.82) * (this.quality?.density ?? 1); // keep density as world grows; low-end GPUs get a thinner forest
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
      // Quadrant-split: one world-spanning InstancedMesh can never be
      // frustum-culled, so every tree/fern vertex-shades every frame on
      // mobile GPUs. Four quadrant meshes cull ~3/4 of that work.
      let first = null;
      const CELL = 768; // 4x4 grid over the 3 km world: real culling
      const cells = new Map();
      for (const sp of spots) {
        const key = Math.floor(sp.x / CELL) + ":" + Math.floor(sp.z / CELL);
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(sp);
      }
      for (const sub of cells.values()) {
        if (!sub.length) continue;
        const m = new THREE.InstancedMesh(geo, mat, sub.length);
        sub.forEach((s, i) => {
          dummy.position.set(s.x, yFn(s), s.z); dummy.rotation.set(s.tilt || 0, s.r, (s.tilt || 0) * 0.7);
          dummy.scale.set(s.s, s.s * (s.sy || 1), s.s); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
          if (colorFn) m.setColorAt(i, colorFn(s, col));
        });
        m.castShadow = shadow; m.receiveShadow = true; m.instanceMatrix.needsUpdate = true;
        m.computeBoundingSphere();
        this.scene.add(m); first = first || m;
      }
      return first;
    };
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1, flatShading: true });
    const leafMat = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true });
    this._windSway(leafMat, 0.055); // trees, ferns, groundcover visibly sway
    const fd = (x, z) => hf.forestDensityAt(x, z);
    const dry = h => h > hf.waterLevel + 0.9;
    // Irregular trees (Akito: no obvious cones/spheres): merged,
    // vertex-displaced foliage blobs clustered off branching trunks.
    // A few variants, still one instanced draw each.
    const merge = parts => {
      let total = 0; const geos = parts.map(([geo, m]) => {
        const g = geo.index ? geo.toNonIndexed() : geo;
        g.applyMatrix4(m); total += g.attributes.position.count; return g;
      });
      const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3);
      let o = 0;
      for (const g of geos) { pos.set(g.attributes.position.array, o * 3);
        nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; }
      const out = new THREE.BufferGeometry();
      out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
      return out;
    };
    const mat4 = (x, y, z, rx=0, ry=0, rz=0, sx=1, sy=1, sz=1) =>
      new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
        new THREE.Vector3(sx, sy, sz));
    const blob = (seed, r) => {
      const g = new THREE.IcosahedronGeometry(r, 1);
      const pos = g.attributes.position, v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        const n = 0.66 + hash2(Math.round(v.x * 10) + seed * 31, Math.round(v.y * 10) + Math.round(v.z * 10)) * 0.72;
        v.multiplyScalar(n); v.y *= 0.78; pos.setXYZ(i, v.x, v.y, v.z);
      }
      g.computeVertexNormals(); return g;
    };
    const canopy = (seed, blobs) => merge(blobs.map(([x, y, z, r], i) =>
      [blob(seed + i * 7, r), mat4(x, y, z, 0, seed + i * 1.7, 0)]));
    const limb = (x0, y0, z0, x1, y1, z1, r0, r1) => {
      const a = new THREE.Vector3(x0, y0, z0), b = new THREE.Vector3(x1, y1, z1);
      const dir = b.clone().sub(a), len = dir.length();
      const q = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      const mid = a.clone().add(b).multiplyScalar(0.5);
      return [new THREE.CylinderGeometry(r1, r0, len, 6),
        new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1))];
    };
    const branchTrunk = (seed, hgt, r, spread = 1) => {
      const lean = (hash2(seed, 77) - 0.5) * 0.5;
      const parts = [
        limb(0, -0.3, 0, lean * 0.4, hgt * 0.55, 0, r, r * 0.72),
        limb(lean * 0.4, hgt * 0.5, 0, lean, hgt * 1.04, 0, r * 0.72, r * 0.34),
      ];
      // 4-5 branches from the trunk axis up into where the canopy sits.
      const nb = 4 + Math.floor(hash2(seed, 78) * 2);
      for (let i = 0; i < nb; i++) {
        const a = seed + i * (Math.PI * 2 / nb) + hash2(seed, i) * 0.7;
        const y0 = hgt * (0.52 + hash2(seed, i + 9) * 0.3);
        const reach = (1.5 + hash2(seed, i + 20) * 1.1) * spread;
        const y1 = hgt + 0.35 + hash2(seed, i + 30) * 1.15;
        parts.push(limb(lean * (y0 / hgt), y0, 0,
          Math.sin(a) * reach, y1, Math.cos(a) * reach, r * 0.42, r * 0.13));
        // twig continuing from branch end, deeper into foliage
        parts.push(limb(Math.sin(a) * reach * 0.82, y1 - 0.25, Math.cos(a) * reach * 0.82,
          Math.sin(a + 0.5) * reach * 1.18, y1 + 0.75, Math.cos(a + 0.5) * reach * 1.18, r * 0.15, r * 0.06));
      }
      return merge(parts);
    };
    const broadCanopies = [
      canopy(3, [[0,0,0,2.6],[-1.9,0.5,0.6,1.7],[1.8,0.7,-0.5,1.8],[0.4,1.5,1.2,1.6],[-0.8,1.3,-1.4,1.5],[1.2,-0.4,1.6,1.3]]),
      canopy(11, [[0,0.3,0,2.3],[2.2,0,0.9,1.6],[-2.0,0.9,-0.8,1.9],[0.9,1.8,-1.1,1.5],[-1.1,1.6,1.3,1.4]]),
      canopy(23, [[0,0,0,2.8],[-2.3,0.2,-0.4,1.5],[2.0,1.0,0.8,1.7],[0,2.0,0,1.7],[1.5,-0.5,-1.7,1.3],[-1.4,-0.3,1.8,1.2]]),
      canopy(37, [[0,0.6,0,2.2],[-1.6,-0.2,1.1,1.5],[1.7,0.2,1.0,1.45],[0.2,1.7,-0.9,1.5],[-0.9,1.2,-1.6,1.25],[1.3,1.5,0.2,1.15]]),
      canopy(43, [[0,0,0,2.45],[-2.5,0.7,0.2,1.35],[2.4,0.5,-0.3,1.4],[0,1.3,1.7,1.35],[-0.4,1.1,-1.8,1.3],[0.6,2.1,0.4,1.2]]),
    ];
    const coniferCanopies = [
      canopy(31, [[0,0,0,2.0],[0.7,1.8,0.3,1.6],[-0.6,3.4,-0.3,1.25],[0.3,4.9,0.2,0.9],[0,6.2,0,0.6]]),
      canopy(41, [[0,0,0,1.8],[-0.8,1.6,0.5,1.45],[0.6,3.1,-0.4,1.1],[-0.2,4.5,0.3,0.8],[0.2,5.8,0,0.55]]),
    ];
    const willowCanopy = canopy(53, [[0,0,0,2.7],[-2.4,-0.7,0.5,1.8],[2.3,-0.6,-0.6,1.9],[0.5,0.9,1.6,1.6],[-0.7,0.7,-1.8,1.5],[1.8,-1.2,1.4,1.2]]);
    const arauCanopy = canopy(67, [[0,0,0,1.7],[-2.2,0.15,0,1.35],[2.2,0.1,0.4,1.4],[0,0.2,-2.1,1.3],[0.4,0.25,2.1,1.25]]);
    const bushGeo2 = canopy(71, [[0,0,0,0.95],[-0.8,0.15,0.3,0.65],[0.75,0.2,-0.3,0.7],[0.1,0.55,0.5,0.55]]);
    const splitInst = (geos, mat, spots, yFn, colorFn) => {
      geos.forEach((geo, gi) => {
        const sub = spots.filter((_, i) => i % geos.length === gi);
        if (sub.length) inst(geo, mat, sub, yFn, colorFn);
      });
    };

    // Broadleaf canopy trees: probability tracks the forest-density field,
    // so stands are dense, edges thin out, meadow stays open (sightlines).
    const broad = place(Math.round(1850*dens), (b, h, x, z) => dry(h) && b !== "badlands" &&
      Math.pow(Math.max(0, fd(x, z) - 0.34) / 0.66, 1.6) * 1.15, true);
    broad.forEach(s => { s.sy = 1; });
    splitInst([branchTrunk(3, 4.6, 0.5), branchTrunk(11, 4.9, 0.46), branchTrunk(23, 4.3, 0.54)],
      trunkMat, broad, s => s.h);
    splitInst(broadCanopies, leafMat, broad, s => s.h + 5.15 * s.s,
      (s, c) => c.setHSL(0.23 + hash2(s.x, s.z) * 0.13, 0.45 + hash2(s.z, s.x) * 0.25, 0.16 + hash2(s.z, s.x) * 0.15));
    // Conifers: forest bench + a sparse badlands fringe, own cluster field.
    const con = place(Math.round(920*dens), (b, h, x, z) => dry(h) &&
      (b === "badlands" ? 0.10 : Math.pow(Math.max(0, fd(x, z) - 0.42) / 0.58, 1.8) *
        (0.35 + fbm(x * 0.002, z * 0.002, 77) * 0.9)), true);
    con.forEach(s => { s.sy = 1; });
    splitInst([branchTrunk(31, 3.6, 0.4, 0.55), branchTrunk(41, 3.9, 0.36, 0.55)], trunkMat, con, s => s.h);
    // Metasequoia (dawn redwood): layered irregular foliage tiers.
    splitInst(coniferCanopies, leafMat, con, s => s.h + 3.3 * s.s,
      (s, c) => c.setHSL(0.30 + hash2(s.x, s.z) * 0.09, 0.4 + hash2(s.z, s.x) * 0.2, 0.18 + hash2(s.x, s.z) * 0.15));
    // Araucaria: straight trunk, umbrella crown — upland/badlands fringe.
    const arau = place(Math.round(110*dens), (b, h, x, z) => dry(h) && (b === "badlands" ? 0.5 :
      fd(x, z) > 0.5 && fbm(x * 0.0022, z * 0.0022, 113) > 0.6 ? 0.7 : false), true);
    arau.forEach(s => { s.sy = 1; s.s *= 1.18; });
    inst(branchTrunk(67, 11.5, 0.42, 1.15), trunkMat, arau, s => s.h);
    inst(arauCanopy, leafMat, arau, s => s.h + 11.9 * s.s,
      (s, c) => c.setHSL(0.35 + hash2(s.x, s.z) * 0.05, 0.45, 0.24 + hash2(s.z, s.x) * 0.1));
    // Willow-like riparian trees: leaning trunks, wide droopy crowns,
    // only near water (river, creeks, lake shores).
    const willows = place(Math.round(420*dens), (b, h, x, z) => {
      if (h < hf.waterLevel + 0.35 || h > hf.waterLevel + 7) return false;
      const wd = hf.waterDistAt(x, z);
      return wd < 34 ? Math.max(0, 1 - wd / 34) * 0.95 : false;
    }, true);
    willows.forEach(s => { s.tilt = 0.10 + hash2(s.x, s.z) * 0.22; s.sy = 1; });
    inst(branchTrunk(53, 4.2, 0.46), trunkMat, willows, s => s.h);
    inst(willowCanopy, leafMat, willows, s => s.h + 4.55 * s.s,
      (s, c) => c.setHSL(0.26 + hash2(s.x, s.z) * 0.07, 0.48, 0.28 + hash2(s.z, s.x) * 0.14));
    // Ferns: forest understory + riparian, thinning into open land.
    const ferns = place(Math.round(4600*dens), (b, h, x, z) => h > hf.waterLevel + 0.5 && b !== "badlands" &&
      (0.18 + fd(x, z) * 0.95 + (b === "riparian" ? 0.35 : 0)));
    const fernGeo = merge(Array.from({ length: 7 }, (_, i) => {
      const a = i / 7 * Math.PI * 2;
      const g = new THREE.ConeGeometry(0.34, 1.9, 5); g.scale(1, 1, 0.32); g.translate(0, 0.95, 0);
      return [g, mat4(0, 0, 0, Math.cos(a) * 1.05, 0, -Math.sin(a) * 1.05)];
    }));
    inst(fernGeo, leafMat, ferns, s => s.h - 0.05 * s.s,
      (s, c) => c.setHSL(0.27 + hash2(s.x, s.z) * 0.10, 0.55, 0.20 + hash2(s.z, s.x) * 0.13), false);
    // Fern/shrub groundcover on the open floodplain. NO grass: Hell Creek
    // is pre-grassland (Smithsonian); open ground was fern + low angiosperm
    // shrub, and Johnson found no evidence of fern prairies either — so
    // open areas stay modest clearings inside a mostly forested plain.
    const grass = place(Math.round(4600*dens), (b, h, x, z) => h > hf.waterLevel + 0.6 &&
      (b === "floodplain" ? 0.95 : b === "woodland" ? 0.5 : b === "riparian" || b === "swamp" ? 0.45 : 0.06));
    const grassGeo = merge(Array.from({ length: 5 }, (_, i) => {
      const a = i / 5 * Math.PI * 2 + 0.6;
      const g = new THREE.ConeGeometry(0.26, 1.1, 5); g.scale(1, 1, 0.36); g.translate(0, 0.55, 0);
      return [g, mat4(0, 0, 0, Math.cos(a) * 0.95, 0, -Math.sin(a) * 0.95)];
    }));
    inst(grassGeo, leafMat, grass, s => s.h - 0.04 * s.s,
      (s, c) => c.setHSL(0.24 + hash2(s.x, s.z) * 0.10, 0.52, 0.23 + hash2(s.z, s.x) * 0.13), false);
    // Cycads: open prairie/floodplain accents.
    const cycads = place(Math.round(240*dens), (b, h) => (b === "floodplain" || b === "woodland" || b === "riparian") && h > hf.waterLevel + 0.8);
    cycads.forEach(s => { s.sy = 1; s.s *= 0.78; });
    inst(new THREE.CylinderGeometry(0.2, 0.32, 1.5, 7), trunkMat, cycads, s => s.h + 0.75 * s.s);
    inst(merge(Array.from({ length: 9 }, (_, i) => {
      const a = i / 9 * Math.PI * 2;
      const g = new THREE.ConeGeometry(0.3, 2.2, 5); g.scale(1, 1, 0.3); g.translate(0, 1.1, 0);
      return [g, mat4(0, 1.5, 0, Math.cos(a) * 1.12, 0, -Math.sin(a) * 1.12)];
    })), leafMat, cycads, s => s.h,
      (s, c) => c.setHSL(0.34 + hash2(s.x, s.z) * 0.05, 0.5, 0.26 + hash2(s.z, s.x) * 0.12));
    // Palms: curved trunk + radiating frond crown, wet lowlands.
    const palms = place(Math.round(260*dens), (b, h, x, z) =>
      h > hf.waterLevel + 0.4 && h < hf.waterLevel + 9 && hf.waterDistAt(x, z) < 60
        ? Math.max(0, 1 - hf.waterDistAt(x, z) / 60) * 0.9 : false);
    palms.forEach(s => { s.sy = 1; });
    const palmTrunk = merge([limb(0, -0.3, 0, 0.35, 2.6, 0, 0.24, 0.18),
      limb(0.35, 2.5, 0, 0.95, 4.9, 0, 0.18, 0.13)]);
    const fronds = [];
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * Math.PI * 2;
      const g = new THREE.ConeGeometry(0.34, 3.1, 5); g.scale(1, 1, 0.24); g.translate(0, 1.55, 0);
      fronds.push([g, mat4(0.95, 4.9, 0, Math.cos(a) * 1.15, 0, -Math.sin(a) * 1.15)]);
    }
    inst(palmTrunk, trunkMat, palms, s => s.h);
    inst(merge(fronds), leafMat, palms, s => s.h,
      (s, c) => c.setHSL(0.31 + hash2(s.x, s.z) * 0.06, 0.5, 0.24 + hash2(s.z, s.x) * 0.1));
    // Tree ferns: short trunk, fountain crown, shaded understory.
    const treeFerns = place(Math.round(340*dens), (b, h, x, z) =>
      h > hf.waterLevel + 0.6 && fd(x, z) > 0.45 ? 0.8 : false);
    treeFerns.forEach(s => { s.sy = 1; s.s *= 0.8; });
    inst(new THREE.CylinderGeometry(0.13, 0.2, 2.4, 6), trunkMat, treeFerns, s => s.h + 1.2 * s.s);
    const tfFronds = [];
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2 + 0.4;
      const g = new THREE.ConeGeometry(0.42, 2.6, 5); g.scale(1, 1, 0.3); g.translate(0, 1.3, 0);
      tfFronds.push([g, mat4(0, 2.4, 0, Math.cos(a) * 1.25, 0, -Math.sin(a) * 1.25)]);
    }
    inst(merge(tfFronds), leafMat, treeFerns, s => s.h,
      (s, c) => c.setHSL(0.29 + hash2(s.x, s.z) * 0.07, 0.55, 0.22 + hash2(s.z, s.x) * 0.12));
    // Bushes peak at the forest edge (intermediate density).
    const bushes = place(Math.round(620*dens), (b, h, x, z) => h > hf.waterLevel + 0.6 && b !== "river" &&
      Math.max(0.08, 1 - Math.abs(fd(x, z) - 0.5) * 2.4));
    inst(bushGeo2, leafMat, bushes, s => s.h + 0.55 * s.s,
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
    rocks.forEach(s => { s.sy = 0.5 + hash2(s.x, s.z) * 0.4; }); // flattened, settled
    const rockGeo = seed => {
      const g = new THREE.IcosahedronGeometry(1.1, 1);
      const pos = g.attributes.position, v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        const n = 0.62 + hash2(Math.round(v.x * 8) + seed * 41,
          Math.round(v.y * 8) + Math.round(v.z * 8)) * 0.75;
        v.multiplyScalar(n); v.x *= 1.18; v.z *= 0.86; pos.setXYZ(i, v.x, v.y, v.z);
      }
      g.computeVertexNormals(); return g;
    };
    splitInst([rockGeo(5), rockGeo(17), rockGeo(29)],
      new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }),
      rocks, s => s.h - 0.18 * s.s, // sunk well into the ground, slope-proof
      (s, c) => c.setHSL(0.07 + hash2(s.x, s.z) * 0.05, 0.12 + hash2(s.z, s.x) * 0.18, 0.34 + hash2(s.x, s.z) * 0.24));
    // Small stones scattered with the rocks and along banks.
    const stones = place(Math.round(1100*dens), (b, h, x, z) => h > hf.waterLevel + 0.15 &&
      (b === "badlands" ? 0.8 : hf.waterDistAt(x, z) < 30 ? 0.55 : 0.12));
    stones.forEach(s => { s.s *= 0.32; s.sy = 0.45 + hash2(s.z, s.x) * 0.4; });
    splitInst([rockGeo(43), rockGeo(59)],
      new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }),
      stones, s => s.h - 0.1 * s.s,
      (s, c) => c.setHSL(0.08 + hash2(s.x, s.z) * 0.04, 0.1 + hash2(s.z, s.x) * 0.15, 0.36 + hash2(s.x, s.z) * 0.22));
    // Tappable flora registry: kind + sphere for tap-to-learn cards.
    this.floraSpots = [];
    const regFlora = (kind, spots, yOff, rMul) => spots.forEach(s =>
      this.floraSpots.push({ kind, x: s.x, y: s.h + yOff * s.s, z: s.z, r: rMul * s.s }));
    regFlora("broadleaf", broad, 4.4, 3.4); regFlora("metasequoia", con, 5.2, 2.6);
    regFlora("araucaria", arau, 9.5, 3.6); regFlora("willow", willows, 4.2, 3.4);
    regFlora("cycad", cycads, 1.4, 1.7); regFlora("fern", ferns, 0.5, 1.5);
    regFlora("horsetail", reeds, 1.1, 0.9); regFlora("bush", bushes, 0.8, 1.5);
    regFlora("palm", palms, 4.2, 2.4); regFlora("treefern", treeFerns, 2.2, 1.9);
    this.vegCounts = { broadleaf: broad.length, conifer: con.length, willows: willows.length,
      ferns: ferns.length, groundcover: grass.length, cycads: cycads.length, bushes: bushes.length,
      palms: palms.length, treeFerns: treeFerns.length, logs: logs.length, snags: snags.length, horsetails: reeds.length, cypressKnees: knees.length, rocks: rocks.length, stones: stones.length };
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
    this._nestEggs = [];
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
            egg.castShadow = true; g.add(egg); this._nestEggs.push(egg);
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
    this.updateGearVisibility();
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
    else if (id === "species") this.hud?.closeSpeciesCard?.();
  }
  closeAllViews(except = null) {
    if (except !== "binoculars" && this.binoculars) this.toggleBinoculars();
    if (except !== "camera" && this.cameraView) this.toggleCameraView();
    if (except !== "journal") this.hud?.closeJournal?.();
    if (except !== "inventory") this.hud?.closeInventory?.();
    if (except !== "customizer" && this.customizing) this.closeCustomizer(false);
    if (except !== "map" && this._mapOpen) this.toggleMap(false);
    if (except !== "camp") this.hud?.closeCamp?.();
    if (except !== "species") this.hud?.closeSpeciesCard?.();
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
    if (open) { this.closeAllViews("map"); this.clearInputState(); this.setRunToggle(false); }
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
      binoculars: "Binoculars: drag anywhere to pan, pinch or tap + to zoom. The readout names places and distances. Tap ✕ Exit to put them down.",
      camera: "Camera: drag to aim, pinch or tap + to zoom, then tap the big round shutter (Space/Enter on a keyboard). The photo lands in your Journal. ✕ Exit puts it down.",
      journal: "Journal: your field tasks, discoveries, photos, sketches, and notes — the record of the expedition, saved on this device.",
      lamp: "Lamp on: light for caves and night. Tap Lamp again to turn it off.",
      camp: "Camp kit: pitch camp on dry land and rest until dawn or dusk. Animals move on while you sleep.",
    };
    if (hints[id]) { this._verbMsg = hints[id]; this._verbMsgT = 6; }
  }
  useItem(id = this.equipped) {
    this.firstUseHint(id);
    if (id === "lamp") this.toggleLamp();
    else if (id === "binoculars") { this.closeAllViews("binoculars"); this.toggleBinoculars(); }
    else if (id === "camera") { this.closeAllViews("camera"); this.toggleCameraView(); }
    else if (id === "camp") this.openCamp();
    else if (id === "journal") {
      const opening = !this.hud?.journalOpen?.();
      if (opening) {
        this.closeAllViews("journal");
        this.clearInputState(); this.setRunToggle(false); // reading = standing still
        this.journalNew = 0; this._syncJournalBadge();
      }
      this.hud?.toggleJournal?.(this.notes, this.photos, n => { this.notes = n; this.save(); },
        undefined, this._herdHint(), this.fieldGuideData(), this.journalHomeData());
      this.updateGearVisibility();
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
  // Gear is held only while in use (Akito): lamp appears in the left
  // hand only when lit; binoculars/camera/journal are not carried
  // visibly at idle.
  updateGearVisibility() {
    const g = this.gearMeshes; if (!g) return;
    if (g.lamp) g.lamp.visible = !!this.lampOn;
    if (g.binoculars) g.binoculars.visible = !!this.binoculars;
    if (g.camera) g.camera.visible = !!this.cameraView;
    if (g.journal) g.journal.visible = !!this.hud?.journalOpen?.();
  }
  camLevels() { return [{ label: "1×", fov: 58 }, { label: "2×", fov: 34 }, { label: "3×", fov: 22 }]; }
  setCamZoom(dir) {
    const levels = this.camLevels();
    this.camZoom = Math.max(0, Math.min(levels.length - 1, (this.camZoom || 0) + dir));
    if (this.cameraView) { this.camera.fov = levels[this.camZoom].fov; this.camera.updateProjectionMatrix(); }
    this.hud?.setCamZoom?.(levels[this.camZoom].label);
    return levels[this.camZoom].label;
  }
  camWheel(deltaY) {
    const next = Math.max(22, Math.min(58, this.camera.fov * Math.exp(deltaY * 0.0016)));
    this.camera.fov = next; this.camera.updateProjectionMatrix();
    const mag = Math.round(58 / next * 10) / 10;
    this.hud?.setCamZoom?.((Number.isInteger(mag) ? mag : mag.toFixed(1)) + "×");
    const levels = this.camLevels();
    this.camZoom = levels.reduce((bi, l, i) =>
      Math.abs(l.fov - next) < Math.abs(levels[bi].fov - next) ? i : bi, 0);
    return next;
  }
  toggleCameraView() {
    this.cameraView = !this.cameraView;
    this.clearInputState();
    if (this.cameraView) this.setRunToggle(false); // aiming = standing still; run never sticks
    if (this.camZoom == null) this.camZoom = 0;
    this.camera.fov = this.cameraView ? this.camLevels()[this.camZoom].fov : 58;
    this.camera.updateProjectionMatrix();
    this.hud?.setCameraView?.(this.cameraView, this.camLevels()[this.camZoom].label);
    if (this.gearMeshes?.camera)
      this.gearMeshes.camera.position.y = this.cameraView ? 0.58 : 0.32; // raise to eye
    this.updateGearVisibility();
  }
  // Binocular zoom levels: label + fov. Drag pans anywhere on screen,
  // pinch/wheel/+/- step levels (Akito: pan/zoom must be obvious).
  binocLevels() { return [{ label: "4×", fov: 24 }, { label: "7×", fov: 13.7 }, { label: "10×", fov: 9.6 }]; }
  // Trackpad two-finger scroll / pinch (ctrl+wheel): smooth FOV
  // magnification, never camera dolly, while glassing.
  binocWheel(deltaY) {
    const cur = this.camera.fov;
    const next = Math.max(9.6, Math.min(26, cur * Math.exp(deltaY * 0.0016)));
    this.camera.fov = next; this.camera.updateProjectionMatrix();
    const mag = Math.round(96 / next * 10) / 10;
    this.hud?.setBinocZoom?.((Number.isInteger(mag) ? mag : mag.toFixed(1)) + "×");
    const levels = this.binocLevels();
    this.binocZoom = levels.reduce((bi, l, i) =>
      Math.abs(l.fov - next) < Math.abs(levels[bi].fov - next) ? i : bi, 0);
    return next;
  }
  setBinocZoom(dir) {
    const levels = this.binocLevels();
    this.binocZoom = Math.max(0, Math.min(levels.length - 1, (this.binocZoom || 0) + dir));
    if (this.binoculars) { this.camera.fov = levels[this.binocZoom].fov; this.camera.updateProjectionMatrix(); }
    this.hud?.setBinocZoom?.(levels[this.binocZoom].label);
    return levels[this.binocZoom].label;
  }
  // State-leak guard (Akito: after binoculars, footsteps but no walk):
  // entering/leaving glassing clears every latched input — joystick,
  // look drag, pointers, keys — and the free-look hold, so movement
  // always works the moment binoculars come down.
  clearInputState() {
    if (this.joy) { this.joy.active = false; this.joy.x = this.joy.y = 0; this.joy.id = null; }
    if (this.look) this.look.id = null;
    this._pointers?.clear(); this._pinchD = 0;
    this.keys?.clear();
    this.lookTimer = 0; this.pitchOffset = 0; this._resettingLook = true;
    const stick = this.hud?.stick; if (stick) stick.hidden = true;
    if (this.player) this.player.speed = 0;
  }
  toggleBinoculars() {
    this.binoculars = !this.binoculars;
    this.clearInputState();
    if (this.binocZoom == null) this.binocZoom = 0;
    this.camera.fov = this.binoculars ? this.binocLevels()[this.binocZoom].fov : 58;
    this.camera.updateProjectionMatrix();
    this.hud?.setBinoculars?.(this.binoculars, this.binocLevels()[this.binocZoom].label);
    if (this.gearMeshes?.binoculars)
      this.gearMeshes.binoculars.position.y = this.binoculars ? 0.62 : 0.30; // raise to eyes
    this.updateGearVisibility();
  }
  // Subject truly in frame: project each visible animal into the
  // viewfinder; credit only what the photograph actually contains,
  // nearest the center. A herd behind you earns nothing.
  _photoSubject() {
    const v = new THREE.Vector3();
    let best = null;
    for (const herd of this.herds || []) {
      if ((herd.playerDist ?? 999) > 220) continue;
      for (const m of herd.members) {
        if (!m.group.visible) continue;
        v.copy(m.pos); v.y = this.heightfield.heightAt(m.pos.x, m.pos.z) + (herd.sp?.h || 1) * 0.55;
        const dist = v.distanceTo(this.camera.position);
        if (dist > 200) continue;
        v.project(this.camera);
        if (v.z > 1 || Math.abs(v.x) > 0.92 || Math.abs(v.y) > 0.92) continue;
        const score = Math.hypot(v.x, v.y) + dist / 900;
        if (!best || score < best.score) best = { herd, score, dist: Math.round(dist) };
      }
    }
    return best;
  }
  _placeName() {
    let best = null;
    for (const lm of this._landmarks())
      { const d = Math.hypot(lm.x - this.player.pos.x, lm.z - this.player.pos.z);
        if (d < 200 && (!best || d < best.d)) best = { name: lm.name, d }; }
    if (best) return best.name;
    return { river: "the river", floodplain: "the floodplain", forest: "the deep forest",
      woodland: "the woodland edge", riparian: "the creek bank", swamp: "the swamp",
      badlands: "the badlands fringe" }[this.heightfield.biomeAt(this.player.pos.x, this.player.pos.z)] || "the valley";
  }
  _weatherWord() {
    const w = this.weather;
    if (w.state === "rain") return w.storm ? "thunderstorm" : "rain";
    if ((w.riverFog || 0) > 0.35) return "river fog";
    if ((w.haze || 0) > 0.35) return "heat haze";
    return { overcast: "overcast", clearing: "clearing skies", clear: "clear sky" }[w.state] || "clear sky";
  }
  capturePhoto() {
    if (!this.cameraView) return;
    try {
      this.audio?.shutter?.();
      this.renderer.render(this.scene, this.camera);
      const src = this.renderer.domElement;
      const cv = document.createElement("canvas");
      cv.width = 384; cv.height = Math.round(384 * src.height / src.width);
      cv.getContext("2d").drawImage(src, 0, 0, cv.width, cv.height);
      const img = cv.toDataURL("image/jpeg", 0.74);
      const subj = this._photoSubject();
      const phase = this.clock.phase, place = this._placeName(), weather = this._weatherWord();
      const subjectName = subj ? (subj.herd.sp?.name || subj.herd.label) : null;
      const label = `${subjectName ? subjectName + " · " : ""}${phase}, Day ${this.clock.day} · ${place} · ${weather}` +
        (subj ? ` · ${subj.dist} m` : "");
      this.photos.unshift({ img, label, subject: subjectName, species: subj?.herd.species || null,
        phase, day: this.clock.day, place, weather });
      this.photos = this.photos.slice(0, 12);
      this.lastPhoto = { subject: subjectName, species: subj?.herd.species || null, label };
      const doneTasks = [];
      if (subj) {
        this._markGuide(subj.herd.species, "seen");
        this._markGuide(subj.herd.species, "photographed");
        const sp = subj.herd.species;
        if (sp === "triceratops" && this._completeTask("photo-triceratops", true)) doneTasks.push("Photograph a Triceratops");
        if ((phase === "dawn" || phase === "dusk") && this._completeTask("photo-golden", true)) doneTasks.push("Photograph an animal at dawn or dusk");
        if ((sp === "avisaurus" || sp === "gar") && this._completeTask("photo-bird-fish", true)) doneTasks.push("Photograph a bird or a fish");
        if (sp === "tyrannosaurus" && this._completeTask("photo-rex", true)) doneTasks.push("Photograph the Tyrannosaurus");
      }
      this.hud?.photoSaved?.(img, "✓ Saved to journal" + (subjectName ? " — " + subjectName : ""));
      this._verbMsg = "📷 Photo saved to your journal" +
        (subjectName ? `: ${subjectName}, ${subj.dist} m, ${phase} at ${place}` : ` — ${phase} at ${place}, ${weather}. No animal in frame`) +
        (doneTasks.length ? ` · ✓ Field task complete: ${doneTasks.join("; ")}` : "");
      this._verbMsgT = 5;
      this.save();
    } catch { this._verbMsg = "The camera shutter sticks. Try again"; this._verbMsgT = 3; }
  }
  // Nearest named place in the view cone, for binocular scouting readout.
  speciesCard(herd) {
    const sp = herd.sp || SPECIES[herd.species] || {};
    const diet = sp.predator ? "Meat — hunter"
      : herd.species === "gar" ? "Fish and small aquatic prey"
      : herd.species === "borealosuchus" ? "Fish, turtles, small dinosaurs"
      : herd.species === "alphadon" ? "Insects, eggs, small prey"
      : herd.species === "avisaurus" ? "Insects and seeds"
      : "Plants — browser/grazer";
    const ages = herd.members.map(m => m.age);
    const group = herd.members.length === 1 ? `Solitary ${ages[0]}`
      : `${herd.members.length} animals (${ages.filter(a=>a==="adult").length} adult, ` +
        `${ages.filter(a=>a==="juvenile").length} juvenile, ${ages.filter(a=>a==="baby").length} baby)`;
    const STORY = {
      triceratops: "A living shield wall. The great frill rises behind its head like a sunburst, two brow horns point forward over eyes that watch you steadily, and the parrot beak crops ferns while hundreds of cheek teeth shear them to pulp. Adults stand between you and the babies without being told.",
      torosaurus: "Triceratops' rarer, grander cousin — the frill is enormous, pierced by two great windows, edged with a crown of bony studs. Whether it is truly its own animal or simply a very old Triceratops, paleontologists still argue over coffee.",
      leptoceratops: "A hornless little ceratopsian, all beak and alertness, built to vanish into the undergrowth. Its frill is a modest collar, not a shield — this animal's defense is its feet.",
      edmontosaurus: "A duck-billed giant with a broad, flat bill for cropping and a battery of over a thousand teeth grinding plant matter like a mill. Herds move through the floodplain in a slow river of backs, honking through resonating crests. One fossil tail carries a healed Tyrannosaurus bite — it escaped, and lived to tell the bone.",
      ankylosaurus: "A walking fortress: armor plates and spikes over its back, a tail ending in a fused club of bone that could shatter a predator's shin. It browses low and unhurried, nearly impossible to startle, because almost nothing can hurt it.",
      pachycephalosaurus: "The dome-headed dinosaur. Its skull roof is solid bone up to 22 centimeters thick, ringed with knobs — built for shoving matches, flank to flank, in the breeding season. Watch the head bob as it sizes up rivals.",
      thescelosaurus: "A small, quick beaked runner, common as sparrows in this valley. Big eyes, long legs, a stiffened tail for balance — it darts between fern patches and freezes, trusting stillness.",
      struthiomimus: "The ostrich mimic: long neck, toothless beak, legs made for running. A flock flows through the trees like water, heads up, ready to burst away at the first wrong sound.",
      anzu: "The 'chicken from hell' — crested, beaked, feathered arms folded at its sides. It struts and clucks through the clearings, a birdlike dinosaur from the family that gave us the oviraptorosaurs.",
      tyrannosaurus: "The apex of this world. Twelve meters of muscle balanced over the hips, a head as long as a bathtub, jaws that could crush bone and swallow it. It does not roar — listen instead for a rumble you feel in your ribs, and footfalls that arrive before the animal does. There are only two in the whole valley. You are looking at one.",
      dakotaraptor: "A giant raptor, feathered, with a sickle claw on each foot held clear of the ground like a drawn knife. It hunts in the dusk light, head cocking, listening.",
      acheroraptor: "A small velociraptorine of the twilight — quick, feathered, sharp-toothed. Its teeth are among the commonest fossils in Hell Creek; in life it was everywhere, and mostly unseen.",
      quetzalcoatlus: "A giraffe-tall pterosaur with a ten-meter wingspan, stalking the floodplain on folded wings like a monstrous stork. When it launches, it vaults into the air on all fours and the sky seems to unfold.",
      borealosuchus: "A crocodylian of the rivers, basking log-still at the bank with only eyes and nostrils above water. Its bellow rolls across the creek at dusk, a sound crocodiles have made for a hundred million years.",
      basilemys: "A thick-shelled land turtle the size of a coffee table, ambling the riverbanks. Its shell is a fortress that outlasts almost everything; even Tyrannosaurus would think twice.",
      alphadon: "A small opossum-like mammal of the night forest floor — one of our own distant kin, living in the dinosaurs' shadow, sniffing out insects and eggs while giants sleep.",
      avisaurus: "An early bird of the canopy, toothed beak and clawed wings, singing at dawn from the branches. Birds like this are the dinosaurs that survived.",
      gar: "An armored river fish in a coat of diamond scales, rolling at the surface at dusk. Gar still swim American rivers today, nearly unchanged.",
    };
    return {
      name: sp.name || herd.label,
      story: STORY[herd.species] || sp.note || "",
      now: `Right now: ${behaviorWord(herd)} · ${this.clock.phase}, Day ${this.clock.day} · about ${Math.round(herd.playerDist || 0)} m away`,
      size: `About ${sp.len} m long, ${sp.h} m at the ${sp.plan === "quad" ? "shoulder/hip" : "hip"} (adult) — you are 1.85 m`,
      diet, group,
      temperament: sp.predator ? "Apex predator — give it room; it will shove, never kill (exploration rules)"
        : sp.flee ? "Skittish — approach slowly, crouching helps"
        : "Calm unless crowded — adults face you if alarmed",
      evidence: (sp.note || "Known from Hell Creek fossils.") +
        " Its colors are unknown — pigments almost never fossilize — and its voice is reasoned from living birds and crocodylians.",
    };
  }
  floraCard(kind, dist) {
    const F = {
      broadleaf: ["Plane-tree / magnolia relative", "Canopy tree, 12-20 m — trunk forks into branches under a broad crown",
        "Shade and leaf litter for the forest floor; seeds and leaves feed browsers",
        "Dense forest stands", "Look up: lobed leaves, peeling bark patches",
        "Platanoid and magnoliid leaves are among the commonest Hell Creek plant fossils; flowering trees already dominated the flora.",
        "Exact species mix and crown shape are reasoned from leaf fossils and living relatives."],
      metasequoia: ["Metasequoia (dawn redwood)", "Conifer, 15-25 m — straight trunk, layered feathery tiers",
        "Swamp and floodplain forest; fallen needles acidify the soil",
        "Forest benches and wet ground", "Feathery opposite branchlets, small round cones",
        "Metasequoia fossils are abundant in Late Cretaceous North America; the genus survives today in China.",
        "Tier spacing and color here follow the living tree."],
      araucaria: ["Araucaria relative", "Emergent conifer, 20-30 m — long bare trunk, umbrella crown on top",
        "Upland landmark tree; heavy seeds feed ground animals",
        "Badlands fringe and uplands", "Whorled branches only near the top, stiff sharp leaves",
        "Araucarian conifers were widespread in the Cretaceous; Hell Creek material of them is fragmentary.",
        "The umbrella silhouette follows living Araucaria."],
      willow: ["Willow-like riparian tree", "8-14 m — leaning trunk, wide drooping crown over the water",
        "Bank shade, roots hold the shore, leaves drop into the creek",
        "River, creek and lake edges", "Narrow leaves, crown leaning toward light over water",
        "Salicoid leaves occur in Hell Creek deposits; true willows were still young as a group.",
        "The drooping habit is borrowed from living riparian trees."],
      cycad: ["Cycad", "1-2 m — squat trunk, rosette of stiff palm-like fronds",
        "Ancient seed plant; toxic seeds, tough leaves few animals eat",
        "Open floodplain and woodland edge", "Fronds radiate from one crown point",
        "Cycad foliage is known from Late Cretaceous floras; the group is far older than flowers.",
        "Trunk height here is modest, like living Zamia."],
      fern: ["Fern", "Knee-to-waist fronds in the understory",
        "Groundcover where dinosaurs walk — no grass existed yet",
        "Forest floor and banks", "Divided fronds unrolling from a central crown",
        "Fern spores and fronds are common Hell Creek fossils; open ground was fern and shrub, not grassland.",
        "Frond density follows modern fern understory."],
      horsetail: ["Horsetail (Equisetum)", "Jointed green stems, 1-2 m, in stands at the water edge",
        "Bank stabilizer; silica-rich stems, poor eating",
        "Every creek and pond margin", "Bamboo-like joints, whorls of tiny branches",
        "Equisetum is a living fossil — Hell Creek stems look much like modern horsetails.",
        "Stand density here is for readability."],
      bush: ["Flowering shrub", "Waist-to-head-high shrub at the forest edge",
        "Flowers for early pollinators, berries and browse at dinosaur height",
        "Forest edges and clearings", "Small leaves, scattered pale blooms",
        "Angiosperm shrubs diversified through the Cretaceous; Hell Creek leaf floras are rich in them. Which exact species this is, leaves alone cannot say."],
      flower: ["Wildflower field", "Heads 15-26 cm across on knee-to-waist stems",
        "Early flowers feeding beetles and other first pollinators",
        "Clearings in the floodplain forest", "Six petals around a golden center, in dense patches",
        "Flowering plants were about 90% of Hell Creek flora; magnolia relatives bore large simple blooms. No one knows their colors — pigments almost never fossilize."],
      magnolia: ["Magnolia-like bloom", "Shrub flower 22-31 cm across, eight pale petals",
        "Beetle-pollinated; tough petals withstand clumsy visitors",
        "Flowering shrubs in clearings", "Large cupped white-pink petals, cone-like center",
        "Magnoliid flowers and leaves are well documented in Late Cretaceous deposits. Their scent is lost to time."],
      lily: ["Water lily", "Bloom 15-22 cm across on a pad up to 77 cm wide",
        "Shade and shelter for fish and frogs at the surface",
        "Ponds, lakes and quiet river edges", "Round pads with a notch, petals opening at the surface",
        "Nymphaeaceae (water-lily family) fossils occur in Cretaceous freshwater deposits.",
        "Pad size follows living Nymphaea."],
      palm: ["Sabal palm relative", "5-8 m — curved trunk, fan of stiff fronds",
        "Wet lowland tree; fruit and shelter at the water edge",
        "Swamp, riparian and lake margins", "Fronds radiate from one crown point, dead skirt below",
        "Palm fossils (Sabalites and relatives) occur in Late Cretaceous North American floras.",
        "Frond shape follows living Sabal."],
      treefern: ["Tree fern", "2-4 m — slender trunk, fountain of divided fronds",
        "Shaded understory; spores, not seeds or flowers",
        "Damp forest interior", "Fronds arch out from a single crown",
        "Tree-fern relatives (Cyatheaceae) have a long fossil record into the Cretaceous.",
        "Crown fullness follows living tree ferns."],
      birds: ["Small early birds", "Sparrow-to-crow sized, feathered, beaked",
        "Insects and seeds; they burst up when something big approaches",
        "Ground and low branches near cover", "Pecking, hopping, then a scattered flush",
        "Enantiornithine birds were diverse in the Late Cretaceous; Avisaurus is a Hell Creek example.",
        "This flock's exact species is a composite."],
    }[kind] || ["Plant", "—", "—", "—", "—", "Hell Creek flora."];
    return { name: F[0], story: F[1] + ". " + F[4] + ".",
      now: `About ${Math.round(dist)} m away · ${this.clock.phase}, Day ${this.clock.day}`,
      labels: ["Size", "Role", "Where it grows", "Look for"],
      size: F[1], diet: F[2], group: F[3], temperament: F[4],
      evidence: F[5] };
  }
  openFloraCard(kind, dist) {
    if (["broadleaf", "metasequoia", "araucaria", "willow", "palm", "treefern"].includes(kind))
      this._completeTask("identify-tree");
    if (["flower", "magnolia", "lily"].includes(kind)) this._completeTask("identify-flower");
    this.closeAllViews("species");
    this.clearInputState?.();
    this.hud?.showSpeciesCard?.(this.floraCard(kind, dist));
  }
  openSpeciesCard(herd) {
    if (!herd) return;
    this.closeAllViews("species");
    this.clearInputState?.();
    this.hud?.showSpeciesCard?.(this.speciesCard(herd));
    this._markGuide(herd.species, "seen");
  }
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
      const adultIdx = ages.map((a, i) => a === "adult" ? i : -1).filter(i => i >= 0);
      const members = ages.map((age, i) => {
        const model = cfg.species === "triceratops"
          ? this._triceratopsModel(age, i + gi * 17)
          : this._animalModel(cfg.species, age, i + gi * 17);
        this.scene.add(model.group);
        const baseRing = Math.max(2.2, Math.min(27, sp.len * 1.95));
        const ring = ages.length === 1 ? 0 : baseRing * (age === "adult" ? 1 : age === "juvenile" ? 0.6 : 0.35);
        const slot = (i / ages.length) * Math.PI * 2;
        // Start spread at formation offsets (not stacked on one point),
        // each with its own behavior brain; young are tied to a mother.
        return { age, ...model, ring, slot, bodyY: model.body.position.y,
          motherIdx: age === "adult" || !adultIdx.length ? -1 : adultIdx[i % adultIdx.length],
          brain: createBrain(i + gi * 31 + 7, age),
          pos: new THREE.Vector3(home.graze[0] + Math.sin(slot) * ring, 0,
                                 home.graze[1] + Math.cos(slot) * ring),
          heading: slot + 1.2, phase: i * 1.7 + gi * 3.1, phaseSeed: i * 1.7 + gi * 3.1,
          headDown: 0, speed: 0, state: "settle", headTarget: 0, lookYaw: 0, flick: 0 };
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
    // Species gait patterns: quadrupeds leave diagonal pairs, bipeds and
    // theropods alternate three-toed prints, crocs sprawl wide, turtles
    // drag. Stride, track width, and print size come from the species.
    const routes = [];
    if (this.world.spawn && this.herds[0])
      routes.push({ a: [this.world.spawn.x, this.world.spawn.z], b: this.herds[0].home.graze, sp: this.herds[0].sp });
    for (const h of this.herds)
      for (const [a, b] of [[h.home.graze, h.home.drink], [h.home.drink, h.home.nest], [h.home.nest, h.home.rest]])
        routes.push({ a, b, sp: h.sp });
    const pts = [];
    for (const { a: [ax, az], b: [bx, bz], sp } of routes) {
      if (ax == null || bx == null || !sp || sp.soar || sp.flock || sp.aquatic) continue;
      const d = Math.hypot(bx - ax, bz - az);
      const quad = ["quad", "croc", "turtle", "mammal"].includes(sp.plan);
      const stride = Math.max(0.5, sp.len * (quad ? 0.42 : 0.62));
      const width = Math.max(0.14, sp.len * (sp.plan === "croc" ? 0.16 : quad ? 0.085 : 0.045));
      const print = Math.max(0.07, Math.min(0.62, sp.len * 0.045));
      const n = Math.floor(d / stride);
      const ux = (bx - ax) / (d || 1), uz = (bz - az) / (d || 1);
      const px = -uz, pz = ux;
      for (let i = 1; i < n; i++) {
        const t = i / n, wob = Math.sin(t * 9 + ax) * 3;
        const cx = ax + (bx - ax) * t + px * wob, cz = az + (bz - az) * t + pz * wob;
        const ry = Math.atan2(bx - ax, bz - az);
        if (quad) { // diagonal pair: FL+HR, then FR+HL, offset along travel
          const ph = i % 2 ? 1 : -1;
          pts.push({ x: cx + px * width * ph, z: cz + pz * width * ph, ry, s: print, toes: 0 });
          pts.push({ x: cx - px * width * ph - ux * stride * 0.32,
                     z: cz - pz * width * ph - uz * stride * 0.32, ry, s: print * 1.12, toes: 0 });
        } else { // alternating three-toed prints, narrow trackway
          const side = i % 2 ? width : -width;
          pts.push({ x: cx + px * side, z: cz + pz * side, ry, s: print, toes: 3 });
        }
      }
    }
    this._trackPts = pts;
    if (!pts.length) return;
    const geo = new THREE.CircleGeometry(0.5, 9); geo.rotateX(-Math.PI / 2); geo.scale(0.8, 1, 1.3);
    const inst = new THREE.InstancedMesh(geo,
      this.trackMat = new THREE.MeshBasicMaterial({ color: 0x2e2416, transparent: true, opacity: 0.48, depthWrite: false }),
      pts.length * 3);
    const dummy = new THREE.Object3D(); let idx = 0;
    for (const p of pts) {
      const y = this.heightfield.heightAt(p.x, p.z) + 0.07;
      if (p.toes === 3) {
        for (const [ox, oz, sc] of [[0, -0.55, 1], [-0.5, 0.05, 0.8], [0.5, 0.05, 0.8]]) {
          const rx = ox * p.s * Math.cos(p.ry) + oz * p.s * Math.sin(p.ry);
          const rz = -ox * p.s * Math.sin(p.ry) + oz * p.s * Math.cos(p.ry);
          dummy.position.set(p.x + rx, y, p.z + rz);
          dummy.rotation.set(0, p.ry + ox * 0.55, 0);
          dummy.scale.set(p.s * sc * 0.55, 1, p.s * sc * 1.15);
          dummy.updateMatrix(); inst.setMatrixAt(idx++, dummy.matrix);
        }
      } else {
        dummy.position.set(p.x, y, p.z); dummy.rotation.set(0, p.ry, 0);
        dummy.scale.set(p.s, 1, p.s); dummy.updateMatrix();
        inst.setMatrixAt(idx++, dummy.matrix);
      }
    }
    inst.count = idx; inst.renderOrder = 1; this.scene.add(inst);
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
    for (const poi of this.world.pointsOfInterest || [])
      if (poi.pondRadius) anchors.push({ x: poi.x, z: poi.z, r: poi.pondRadius * 0.6 });
    for (let z = -1200; z <= 1200; z += 240) // main river, incl. near spawn
      anchors.push({ x: riverCenterX(z, this.world), z, r: 46 });
    for (const c of this.world.creeks || [])
      for (const pt of c.points) anchors.push({ x: pt[0], z: pt[1], r: 20 });
    this._sl = { anchors, t: 0, flush: null, flushCd: 0, prints: [], printIdx: 0, lastPrint: null };
    const dummy = new THREE.Object3D(); this._slDummy = dummy;
    const std = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, flatShading: true, ...o });
    // Dragonflies: instanced bodies + wing planes, orbiting water anchors.
    const N = 72;
    this._sl.flies = Array.from({ length: N }, (_, i) => ({
      a: anchors[i % anchors.length], ph: i * 2.399, rad: 3 + (i % 9) * 3.2, h: 0.8 + (i % 5) * 0.45, sp: 0.5 + (i % 4) * 0.17 }));
    const bodyGeo = new THREE.ConeGeometry(0.09, 0.95, 6); bodyGeo.rotateX(Math.PI / 2);
    this._sl.flyBody = new THREE.InstancedMesh(bodyGeo, std(0x2e7f86), N);
    const wingGeo = new THREE.PlaneGeometry(1.5, 0.30); wingGeo.rotateX(-Math.PI / 2);
    this._sl.flyWing = new THREE.InstancedMesh(wingGeo,
      new THREE.MeshBasicMaterial({ color: 0xdff4ff, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }), N);
    // Basking turtles on logs at lake edges (static).
    const bask = [];
    for (const l of lakes) for (let i = 0; i < 5; i++) {
      const ang = i * 2.1 + l.x, x = l.x + Math.cos(ang) * l.radius * 0.82, z = l.z + Math.sin(ang) * l.radius * 0.82;
      bask.push({ x, z, ry: ang }); }
    const logGeo = new THREE.CylinderGeometry(0.42, 0.5, 6.2, 8); logGeo.rotateZ(Math.PI / 2);
    const logs = new THREE.InstancedMesh(logGeo, std(0x6b4e33), bask.length);
    const shellGeo = new THREE.SphereGeometry(0.62, 10, 7); shellGeo.scale(1, 0.48, 1.3);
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
    const ripGeo = new THREE.RingGeometry(0.55, 0.85, 20); ripGeo.rotateX(-Math.PI / 2);
    this._sl.ripples = new THREE.InstancedMesh(ripGeo,
      new THREE.MeshBasicMaterial({ color: 0xeaf7ff, transparent: true, opacity: 0.55, depthWrite: false }), 24);
    this._sl.rip = Array.from({ length: 24 }, () => ({ x: 0, z: 0, age: 99 }));
    this._sl.ripIdx = 0; this._sl.ripT = 0;
    // Fish bodies at the surface (gar rolls) — visible, not just rings.
    const fishGeo = new THREE.ConeGeometry(0.16, 1.15, 7); fishGeo.rotateX(Math.PI / 2); fishGeo.scale(0.55, 1, 1);
    this._sl.fish = new THREE.InstancedMesh(fishGeo, std(0x4e6e5e), 24);
    // Flushing birds: one instanced flock that bursts up and resettles.
    const birdGeo = new THREE.ConeGeometry(0.17, 0.72, 7); birdGeo.rotateX(-Math.PI / 2.2);
    this._sl.birds = new THREE.InstancedMesh(birdGeo, std(0x6e5638), 26);
    const bWingGeo = new THREE.PlaneGeometry(1.25, 0.34); bWingGeo.rotateX(-Math.PI / 2);
    this._sl.birdWings = new THREE.InstancedMesh(bWingGeo,
      new THREE.MeshStandardMaterial({ color: 0x8a6f4d, side: THREE.DoubleSide, roughness: 0.9 }), 26);
    this._sl.birds.visible = this._sl.birdWings.visible = false;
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
    const printGeo = new THREE.CircleGeometry(0.105, 8); printGeo.rotateX(-Math.PI / 2); printGeo.scale(0.72, 1, 1.65);
    this._sl.printMesh = new THREE.InstancedMesh(printGeo,
      new THREE.MeshBasicMaterial({ color: 0x2e2416, transparent: true, opacity: 0.45, depthWrite: false }), 70);
    this._sl.printMesh.renderOrder = 1;
    for (const m of [this._sl.flyBody, this._sl.flyWing, logs, shells, this._sl.ripples, this._sl.fish, this._sl.birds, this._sl.birdWings, ferns, this._sl.printMesh]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; this.scene.add(m);
    }
  }
  // Period-correct flowers: Hell Creek angiosperms were already dominant
  // (~90% of flora) — magnolia/laurel relatives, platanoids, water lilies
  // (Nymphaeaceae) on ponds, flowering shrubs in clearings. No grass,
  // no villages/cottages/humans besides the player. Instanced, 4 draws.
  _buildFlowers() {
    // Flowers that READ as flowers (Akito, Dec 28): instanced petals
    // around a center, on a stem growing from the ground. Dense field
    // patches in clearings + magnolia-like blooms on shrubs + lilies.
    // Petal/center/stem meshes are split by quadrant and frustum-culled.
    const dummy = new THREE.Object3D();
    const std = c => this._windSway(
      new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, flatShading: false }), 0.05);
    const wl = this.baseWaterLevel ?? this.world.waterLevel ?? 2.2;
    const cols = [0xf6efe0, 0xeaa9c4, 0xf2d98a, 0xd98ab0, 0xffffff].map(c => new THREE.Color(c));
    const centerCol = new THREE.Color(0xe8a83c);
    const flowers = []; // {x,y,z,stem,scale,petals,color,tilt}
    // Dense ground-level flower fields in clearings.
    let patches = 0; this._flowerPatchCenters = [];
    for (let i = 0; i < 6000 && patches < Math.round(120 * (this.quality?.density ?? 1)); i++) {
      const cx = (hash2(i, 7, 991) - 0.5) * 2600, cz = (hash2(i, 13, 997) - 0.5) * 2600;
      const ch = this.heightfield.heightAt(cx, cz);
      if (ch < wl + 0.9 || ch > 24) continue;
      if (this.heightfield.forestDensityAt(cx, cz) > 0.48) continue; // clearings
      patches++; this._flowerPatchCenters.push([cx, cz]);
      const patchCols = [[0,4],[1,3],[2,0],[1,4],[3,2]][i % 5].map(j => cols[j]);
      const patchPetals = [6, 5, 8, 6, 5][i % 5];
      const pr = 5.5 + hash2(i, 3, 983) * 7, n = 72; // tighter, denser fields
      for (let k = 0; k < n; k++) {
        const a = hash2(i * 31 + k, 1, 967) * Math.PI * 2;
        const d = Math.sqrt(hash2(i * 31 + k, 2, 963)) * pr;
        const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
        const h = this.heightfield.heightAt(x, z);
        if (h < wl + 0.6) continue;
        flowers.push({ x, y: h, z, stem: 0.45 + hash2(k, i, 959) * 0.5, // knee-to-waist
          scale: 0.07 + hash2(k, i, 953) * 0.05, petals: patchPetals, // head 15-26 cm across
          color: patchCols[Math.floor(hash2(k, i, 947) * patchCols.length) % patchCols.length] });
      }
    }
    this._flowerPatches = patches;
    // Flowering shrubs with magnolia-like blooms (bigger, 8 petals).
    const shrubs = [];
    for (let i = 0; i < 2600 && shrubs.length < 300; i++) {
      const x = (hash2(i, 17, 991) - 0.5) * 2700, z = (hash2(i, 19, 997) - 0.5) * 2700;
      const h = this.heightfield.heightAt(x, z);
      if (h < wl + 0.8 || h > 26) continue;
      if (this.heightfield.forestDensityAt(x, z) > 0.62) continue;
      shrubs.push([x, h, z, 0.7 + hash2(i, 5, 977) * 0.9]);
      for (let k = 0; k < 3; k++)
        flowers.push({ x: x + (hash2(i * 7 + k, 1, 967) - 0.5) * 1.6,
          y: h + 0.55, z: z + (hash2(i * 7 + k, 4, 959) - 0.5) * 1.6,
          stem: 0.2 + hash2(i + k, 2, 963) * 0.25, scale: 0.1 + hash2(i + k, 6, 953) * 0.045, // magnolia bloom 22-31 cm
          petals: 8, color: cols[k % 2 ? 0 : 1] });
    }
    const shrubMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 9), std(0x4a6e38), Math.max(1, shrubs.length));
    shrubs.forEach(([x, h, z, sc], i) => {
      dummy.position.set(x, h + 0.45 * sc, z); dummy.rotation.set(0, i * 2.4, 0);
      dummy.scale.set(sc * 1.15, sc * 0.72, sc * 1.15); dummy.updateMatrix();
      shrubMesh.setMatrixAt(i, dummy.matrix);
    });
    // Water lilies: pads + petal blooms.
    const pads = [], waterSpots = [];
    for (const l of this.world.lakes || []) waterSpots.push([l.x, l.z, l.radius * 0.72]);
    for (const poi of this.world.pointsOfInterest || [])
      if (poi.pondRadius) waterSpots.push([poi.x, poi.z, poi.pondRadius * 0.8]);
    for (let z = -1100; z <= 1100; z += 200) waterSpots.push([riverCenterX(z, this.world), z, 34]);
    for (const [cx, cz, r] of waterSpots)
      for (let i = 0; i < 26; i++) {
        const a = hash2(i, cx | 0, 941) * Math.PI * 2, d = Math.sqrt(hash2(i, cz | 0, 937)) * r;
        const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
        if (this.heightfield.heightAt(x, z) > wl - 0.15) continue;
        pads.push([x, z, hash2(i, 9, 929)]);
        if (i % 3 === 0) flowers.push({ x, y: wl + 0.02, z, stem: 0.07,
          scale: 0.07 + hash2(i, 9, 929) * 0.03, petals: 8, color: cols[i % 2 ? 1 : 4] }); // lily bloom 15-22 cm
      }
    const padGeo = new THREE.CircleGeometry(0.55, 12); padGeo.rotateX(-Math.PI / 2);
    const padMesh = new THREE.InstancedMesh(padGeo, std(0x3e6e42), Math.max(1, pads.length));
    pads.forEach(([x, z, t], i) => {
      dummy.position.set(x, wl + 0.05, z); dummy.rotation.set(0, i * 2.1, 0);
      const sc = 0.32 + t * 0.38; dummy.scale.set(sc, 1, sc); // pad 35-77 cm across dummy.updateMatrix();
      padMesh.setMatrixAt(i, dummy.matrix);
    });
    // Petals / centers / stems, quadrant-split for frustum culling.
    const petalGeo = new THREE.SphereGeometry(1, 8, 6);
    petalGeo.scale(0.30, 0.075, 0.58); petalGeo.translate(0, 0, 0.50);
    const centerGeo = new THREE.SphereGeometry(0.2, 8, 6); centerGeo.scale(1, 0.7, 1);
    const stemGeo = new THREE.CylinderGeometry(0.022, 0.032, 1, 5); stemGeo.translate(0, 0.5, 0);
    const quad = f => (f.x >= 0 ? 1 : 0) + (f.z >= 0 ? 2 : 0);
    for (let q = 0; q < 4; q++) {
      const fs = flowers.filter(f => quad(f) === q);
      if (!fs.length) continue;
      const petalCount = fs.reduce((a, f) => a + f.petals, 0);
      const petals = new THREE.InstancedMesh(petalGeo,
        this._windSway(new THREE.MeshStandardMaterial({ roughness: 0.72, flatShading: false }), 0.085), petalCount);
      const centers = new THREE.InstancedMesh(centerGeo, std(0xe8a83c), fs.length);
      const stems = new THREE.InstancedMesh(stemGeo, std(0x4d7d3a), fs.length);
      let pi = 0;
      fs.forEach((f, i) => {
        const hy = f.y + f.stem;
        dummy.position.set(f.x, f.y, f.z); dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0.85, f.stem, 0.85); dummy.updateMatrix(); // slender stem
        stems.setMatrixAt(i, dummy.matrix);
        dummy.position.set(f.x, hy, f.z); dummy.scale.setScalar(f.scale);
        dummy.updateMatrix(); centers.setMatrixAt(i, dummy.matrix);
        for (let k = 0; k < f.petals; k++) {
          dummy.position.set(f.x, hy, f.z);
          dummy.rotation.set(-0.24, k / f.petals * Math.PI * 2, 0, "YXZ");
          dummy.scale.setScalar(f.scale); dummy.updateMatrix();
          petals.setMatrixAt(pi, dummy.matrix);
          petals.setColorAt(pi, f.color); pi++;
        }
      });
      for (const m of [petals, centers, stems]) {
        m.castShadow = false; m.receiveShadow = true;
        m.computeBoundingSphere(); this.scene.add(m);
      }
    }
    this._flowerCount = flowers.length;
    this.floraSpots = this.floraSpots || [];
    for (const [cx, cz] of this._flowerPatchCenters)
      this.floraSpots.push({ kind: "flower", x: cx, y: this.heightfield.heightAt(cx, cz) + 0.7, z: cz, r: 7 });
    for (const [x, h, z] of shrubs.slice(0, 300))
      this.floraSpots.push({ kind: "magnolia", x, y: h + 1.1, z, r: 1.6 });
    for (const [x, z] of pads.filter((_, i) => i % 4 === 0))
      this.floraSpots.push({ kind: "lily", x, y: wl + 0.3, z, r: 1.1 });
    for (const m of [shrubMesh, padMesh]) {
      m.frustumCulled = false; m.castShadow = false; m.receiveShadow = true; this.scene.add(m);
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
      sl.ripT = 0.35 + Math.random() * 0.8;
      const a = sl.anchors.reduce((b, c) => Math.hypot(c.x - p.x, c.z - p.z) < Math.hypot(b.x - p.x, b.z - p.z) ? c : b, sl.anchors[0]);
      const r = sl.rip[sl.ripIdx++ % sl.rip.length];
      // Fish only in water: retry until the spot is below water level.
      let placed = false;
      for (let tries = 0; tries < 14 && !placed; tries++) {
        const x = a.x + (Math.random() - 0.5) * a.r * 1.5;
        const z = a.z + (Math.random() - 0.5) * a.r * 1.5;
        if (this.heightfield.heightAt(x, z) < this.heightfield.waterLevel - 0.35) {
          r.x = x; r.z = z; placed = true;
        }
      }
      r.age = placed ? 0 : 99;
    }
    sl.rip.forEach((r, i) => {
      r.age += dt;
      const inWater = this.heightfield.heightAt(r.x, r.z) < this.heightfield.waterLevel - 0.2;
      const s = r.age > 2.6 || !inWater ? 0.001 : 0.5 + r.age * 1.5;
      dummy.position.set(r.x, (this.world.waterLevel ?? 0) + 0.06, r.z);
      dummy.rotation.set(0, 0, 0); dummy.scale.set(s, 1, s);
      dummy.updateMatrix(); sl.ripples.setMatrixAt(i, dummy.matrix);
      const arc = r.age > 1.4 || !inWater ? 0.001 : Math.sin(Math.min(1, r.age / 1.4) * Math.PI);
      dummy.position.set(r.x, (this.world.waterLevel ?? 0) - 0.12 + arc * 0.34, r.z);
      dummy.rotation.set(-0.5 + arc * 0.9, i * 2.4, 0); dummy.scale.setScalar(Math.max(0.001, arc));
      dummy.updateMatrix(); sl.fish.setMatrixAt(i, dummy.matrix);
    });
    sl.fish.instanceMatrix.needsUpdate = true;
    sl.ripples.instanceMatrix.needsUpdate = true; dummy.scale.setScalar(1);
    // Birds flush: individual boids, randomized — burst, spread, flap,
    // fly far off, land elsewhere later. No identical circle animation.
    sl.flushCd -= dt;
    // Perched flock: visible, still, on the ground/understory before any
    // flush — birds are never invisible-then-hovering.
    if (!sl.flush && day && sl.flushCd <= 0 && !sl.perch) {
      const a = this.player.heading + (Math.random() - 0.5) * 1.6;
      const bx = p.x + Math.sin(a) * 42, bz = p.z + Math.cos(a) * 42;
      sl.perch = { x: bx, z: bz, birds: Array.from({ length: 26 }, (_, i) => {
        const aa = Math.random() * Math.PI * 2, r = Math.random() * 9;
        const x = bx + Math.cos(aa) * r, z = bz + Math.sin(aa) * r;
        return { x, z, y: this.heightfield.heightAt(x, z) + 0.32,
          ry: Math.random() * Math.PI * 2, sc: 0.8 + Math.random() * 0.55, ph: Math.random() * 9 };
      }) };
      sl.birds.visible = sl.birdWings.visible = true;
    }
    if (sl.perch && !sl.flush) {
      const dPerch = Math.hypot(sl.perch.x - p.x, sl.perch.z - p.z);
      if (!day || dPerch > 170) { sl.perch = null; sl.birds.visible = sl.birdWings.visible = false; sl.flushCd = 18; }
      else sl.perch.birds.forEach((b, i) => {
        // Living birds: peck at the ground, hop, look around.
        const peck = Math.max(0, Math.sin(sl.t * 2.6 + b.ph * 3)) ** 6;
        const hop = Math.max(0, Math.sin(sl.t * 0.7 + b.ph * 5)) ** 24 * 0.35;
        dummy.position.set(b.x + Math.sin(b.ry) * hop * 0.4, b.y + hop, b.z + Math.cos(b.ry) * hop * 0.4);
        dummy.rotation.set(peck * 0.85, b.ry + Math.sin(sl.t * 0.9 + b.ph) * 0.5, 0);
        dummy.scale.setScalar(b.sc); dummy.updateMatrix(); sl.birds.setMatrixAt(i, dummy.matrix);
        dummy.scale.x *= 0.22; dummy.updateMatrix(); sl.birdWings.setMatrixAt(i, dummy.matrix); // folded
      });
      if (sl.perch) { sl.birds.instanceMatrix.needsUpdate = true; sl.birdWings.instanceMatrix.needsUpdate = true; }
    }
    if (!sl.flush && day && sl.flushCd <= 0 && sl.perch) {
      const pred = (this.herds || []).find(h => h.sp?.predator &&
        Math.hypot(h.center.x - p.x, h.center.z - p.z) < 150);
      const running = this.player.speed > 5.2;
      const close = Math.hypot(sl.perch.x - p.x, sl.perch.z - p.z) < 17;
      if (pred || running || close) {
        const bx = sl.perch.x, bz = sl.perch.z;
        const away = Math.atan2(bx - p.x, bz - p.z) + (Math.random() - 0.5) * 1.1;
        const landD = 240 + Math.random() * 220;
        const lx = bx + Math.sin(away) * landD, lz = bz + Math.cos(away) * landD;
        const gy = this.heightfield.heightAt(bx, bz);
        const perchBirds = sl.perch.birds; sl.perch = null;
        sl.flush = { age: 0, birds: Array.from({ length: 26 }, (_, i) => {
          const pb = perchBirds[i];
          return { x: pb.x, y: pb.y, z: pb.z,
            vx: Math.sin(Math.random() * Math.PI * 2) * (4 + Math.random() * 5),
            vy: 2.5 + Math.random() * 3, vz: Math.cos(Math.random() * Math.PI * 2) * (4 + Math.random() * 5),
            delay: Math.random() * 0.55, flapHz: 7 + Math.random() * 5, ph: Math.random() * 9,
            sc: 0.8 + Math.random() * 0.55, cruise: 11 + Math.random() * 6,
            lx: lx + (Math.random() - 0.5) * 46, lz: lz + (Math.random() - 0.5) * 46,
            wob: 0.6 + Math.random() * 1.4 };
        }) };
        sl.birds.visible = sl.birdWings.visible = true;
        if (pred && this._verbMsgT <= 0) {
          this._verbMsg = "Birds burst from the trees — something big is moving nearby";
          this._verbMsgT = 5;
        }
      }
    }
    if (sl.flush) {
      sl.flush.age += dt; const B = sl.flush.birds;
      let alive = 0;
      B.forEach((b, i) => {
        if (sl.flush.age < b.delay) { dummy.scale.setScalar(0.001); dummy.position.set(b.x, -60, b.z); }
        else {
          alive++;
          // Each bird flies its OWN line to its OWN landing spot.
          // No cohesion, no alignment, no leader formation, no circles.
          const dl = Math.hypot(b.lx - b.x, b.lz - b.z);
          const groundY = this.heightfield.heightAt(b.x, b.z);
          const targetY = dl > 70 ? groundY + 15 + b.wob * 5 : this.heightfield.heightAt(b.lx, b.lz) + 0.4;
          const scatter = sl.flush.age < 1.4;
          let gx = scatter ? b.vx : (b.lx - b.x) / Math.max(1, dl) * b.cruise;
          let gz = scatter ? b.vz : (b.lz - b.z) / Math.max(1, dl) * b.cruise;
          let gy2 = scatter ? 4.5 : Math.max(-3.2, Math.min(4.2, (targetY - b.y) * 0.35));
          // mild separation only, so birds don't overlap
          for (const o of B) { if (o === b) continue;
            const dx = b.x - o.x, dz = b.z - o.z, d2 = dx * dx + dz * dz;
            if (d2 < 4 && d2 > 0.01) { gx += dx / d2 * 2.2; gz += dz / d2 * 2.2; } }
          b.vx += (gx - b.vx) * Math.min(1, dt * 0.9);
          b.vy += (gy2 - b.vy) * Math.min(1, dt * 1.4)
            + Math.sin(sl.t * b.wob * 2.1 + b.ph) * dt * 1.6;
          b.vz += (gz - b.vz) * Math.min(1, dt * 0.9);
          b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
          const fade = 1; // land at full size; flock hides once settled
          dummy.position.set(b.x, b.y, b.z);
          dummy.rotation.set(Math.max(-0.5, Math.min(0.5, -b.vy * 0.09)),
            Math.atan2(-b.vx, -b.vz), Math.sin(sl.t * b.flapHz + b.ph) * 0.38);
          dummy.scale.setScalar(b.sc * fade);
        }
        dummy.updateMatrix(); sl.birds.setMatrixAt(i, dummy.matrix);
        const flap = 0.25 + Math.abs(Math.sin(sl.t * b.flapHz * 1.6 + b.ph)) * 0.95;
        dummy.scale.x *= flap; dummy.updateMatrix(); sl.birdWings.setMatrixAt(i, dummy.matrix);
      });
      sl.birds.instanceMatrix.needsUpdate = true;
      sl.birdWings.instanceMatrix.needsUpdate = true;
      const done = sl.flush.age > 34 || B.every(b => Math.hypot(b.lx - b.x, b.lz - b.z) < 13);
      if (done) { sl.flush = null; sl.birds.visible = sl.birdWings.visible = false; sl.flushCd = 40 + Math.random() * 50; }
    }
    // Player footprints, fading.
    const speed = this.player.speed || 0;
    if (speed > 0.6 && this.player.grounded && this.player.water === "dry") {
      if (!sl.lastPrint || Math.hypot(p.x - sl.lastPrint.x, p.z - sl.lastPrint.z) > 0.72) {
        sl.lastPrint = { x: p.x, z: p.z };
        const side = (sl.printIdx % 2 ? 1 : -1) * 0.115; // alternating left/right
        const fx = -Math.sin(this.player.heading), fz = -Math.cos(this.player.heading);
        sl.prints[sl.printIdx++ % 70] = { x: p.x - fz * side, z: p.z + fx * side,
          ry: this.player.heading + (side > 0 ? 0.06 : -0.06), age: 0 };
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
  // Anatomy rules (Dec 28 playtest: detached legs/necks, duck-bills
  // "huge and weird"): every limb/neck/tail is a tapered segment drawn
  // BETWEEN two joints, so parts cannot detach; torso size comes from
  // height, not total length (length includes head + tail); feet land
  // exactly on y=0; babies get bigger heads / shorter necks, not just
  // a shrunken adult. Smooth shading + tapered forms, fewer boxes.
  _animalModel(speciesId, age, seed) {
    const sp = SPECIES[speciesId];
    const sc = speciesId === "tyrannosaurus"
      ? (age === "juvenile" ? 0.64 : age === "baby" ? 0.34 : 1.04)
      : (AGE_SCALE[age] || 1);
    const L = sp.len * sc, H = sp.h * sc, F = sp.feature, plan = sp.plan;
    const baby = age === "baby", juv = age === "juvenile";
    const headK = baby ? 1.38 : juv ? 1.16 : 1;      // young: bigger head
    const neckK = baby ? 0.72 : juv ? 0.88 : 1;      // young: shorter neck
    const g = new THREE.Group();
    const M = (c, r = 0.92) => new THREE.MeshStandardMaterial({ color: c, roughness: r, flatShading: false });
    const hideC = new THREE.Color(sp.color);
    const hide = M(sp.color), dark = M(hideC.clone().multiplyScalar(0.78).getHex()),
      accent = M(hideC.clone().lerp(new THREE.Color(sp.accent), 0.72).getHex()),
      bone = M(0xd8cdb4, 0.55), eyeM = M(0x1c1712, 0.35);
    const add = (parent, geo, mat, x, y, z, sx=1, sy=1, sz=1) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z);
      m.scale.set(sx, sy, sz); m.castShadow = true; parent.add(m); return m;
    };
    const ell = (parent, rx, ry, rz, mat, x, y, z) =>
      add(parent, new THREE.SphereGeometry(1, 14, 10), mat, x, y, z, rx, ry, rz);
    // Tapered segment between two joints — the anti-detachment primitive.
    const seg = (parent, ax, ay, az, bx, by, bz, r1, r2, mat) => {
      const a = new THREE.Vector3(ax, ay, az), b = new THREE.Vector3(bx, by, bz);
      const d = b.clone().sub(a), len = Math.max(0.001, d.length());
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, len, 14), mat);
      m.position.copy(a).addScaledVector(d, 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      m.castShadow = true; parent.add(m); return m;
    };
    const cone = (parent, r, len, mat, x, y, z, rx=0, rz=0) => {
      const m = add(parent, new THREE.ConeGeometry(r, len, 12), mat, x, y, z);
      m.rotation.x = rx; m.rotation.z = rz; return m;
    };

    // --- Torso proportions by plan (research silhouettes, RESEARCH.md) ---
    const P = {
      quad:      { torso: 0.44, r: 0.33, bodyY: 0.60, wide: 0.84 },
      biped:     { torso: 0.37, r: 0.27, bodyY: 0.57, wide: 0.78 },
      theropod:  { torso: 0.38, r: 0.28, bodyY: 0.56, wide: 0.80 },
      pterosaur: { torso: 0.30, r: 0.17, bodyY: 0.50, wide: 0.80 },
      croc:      { torso: 0.52, r: 0.40, bodyY: 0.55, wide: 1.05 },
      turtle:    { torso: 0.62, r: 0.48, bodyY: 0.52, wide: 1.02 },
      mammal:    { torso: 0.52, r: 0.34, bodyY: 0.58, wide: 0.80 },
      bird:      { torso: 0.52, r: 0.36, bodyY: 0.56, wide: 0.78 },
      fish:      { torso: 0.60, r: 0.46, bodyY: 0.10, wide: 0.55 },
    }[plan] || { torso: 0.44, r: 0.32, bodyY: 0.58, wide: 0.82 };
    if (F === "armor-club") { P.torso = 0.50; P.wide = 1.22; P.bodyY = 0.55; }
    if (F === "duckbill") { P.torso = 0.42; P.r = 0.34; }
    if (F === "rex") { P.bodyY = 0.62; P.torso = 0.36; P.r = 0.30; } // hips high, chest up
    const torsoLen = L * P.torso;
    const R = H * P.r * (baby ? 1.1 : 1);
    const bodyY = plan === "fish" ? H * 0.35 : H * P.bodyY;
    const body = new THREE.Group(); body.position.y = bodyY; g.add(body);
    const biped = ["biped", "theropod"].includes(plan);
    const torso = ell(body, R * P.wide, R, torsoLen / 2, hide, 0, 0, 0);
    if (biped) torso.rotation.x = F === "rex" ? 0.05 : 0.16; // rex: spine near-level, balanced
    ell(body, R * P.wide * 0.88, R * 0.82, torsoLen * 0.40, dark, 0, -R * 0.38, torsoLen * 0.04); // belly
    if (plan !== "turtle") { // dorsal stripe + flank band: pattern reads at distance
      ell(body, R * P.wide * 0.46, R * 0.42, torsoLen * 0.44, accent, 0, R * 0.78, torsoLen * 0.02);
    }
    if (plan === "quad" || plan === "mammal") { // shoulder + hip masses
      ell(body, R * P.wide * 0.92, R * 0.92, R * 1.05, hide, 0, R * 0.10, -torsoLen * 0.34);
      ell(body, R * P.wide * 0.95, R * 0.95, R * 1.1, hide, 0, R * 0.08, torsoLen * 0.34);
    }
    if (F === "duckbill") // deep stiff tail base + back ridge (hadrosaur)
      ell(body, R * 0.42, R * 0.45, torsoLen * 0.30, dark, 0, R * 0.78, torsoLen * 0.16);

    // --- Tail: jointed taper from the rear of the torso ---
    const tail = new THREE.Group(); tail.position.set(0, R * 0.18, torsoLen * 0.46); body.add(tail);
    const tailLen = L * (plan === "fish" ? 0.26 : plan === "bird" ? 0.24 : plan === "turtle" ? 0.10
      : plan === "pterosaur" ? 0.16 : biped ? 0.42 : 0.36) * (baby ? 0.8 : 1);
    const tailDrop = plan === "croc" || plan === "turtle" ? 0.55 : F === "rex" ? 0.02 : F === "duckbill" ? 0.10 : 0.22; // rex tail straight counterbalance
    {
      let px = 0, py = 0, pz = 0, pr = R * (plan === "fish" ? 0.7 : F === "armor-club" ? 0.85 : 0.62);
      const n = 3;
      for (let i = 1; i <= n; i++) {
        const t = i / n, nz = tailLen * t, ny = -tailLen * tailDrop * t * t + (biped ? tailLen * 0.10 * t : 0);
        const nr = Math.max(0.012, pr * (1 - t * 0.82));
        seg(tail, px, py, pz, 0, ny, nz, pr, nr, i % 2 ? hide : dark);
        px = 0; py = ny; pz = nz; pr = nr;
      }
      if (F === "armor-club") ell(tail, L * 0.075, L * 0.06, L * 0.10, accent, 0, py, pz + L * 0.03);
      if (F === "snout-fish") { const fin = ell(tail, 0.02, L * 0.10, L * 0.09, accent, 0, py, pz + L * 0.05); fin.rotation.x = 0.2; }
      if (plan === "bird") ell(tail, L * 0.09, 0.018, L * 0.13, accent, 0, py, pz + L * 0.05); // tail fan
      if (plan === "mammal") seg(tail, 0, py, pz, 0, py + L * 0.10, pz + L * 0.16, pr, 0.01, dark);
    }

    // --- Legs: hip -> knee -> foot, feet exactly on the ground ---
    const legs = [];
    const legAt = (lx, lz, hipY, thick, baseHip = 0, baseKnee = 0, splay = 0, footLen = null) => {
      const hip = new THREE.Group(); hip.position.set(lx, hipY, lz);
      hip.rotation.z = splay; g.add(hip);
      const footH = Math.max(0.02, H * 0.045);
      const drop = (hipY - footH / 2) / Math.max(0.55, Math.cos(splay));
      const upper = drop * 0.54;
      const lower = Math.max(0.02, (drop - upper * Math.cos(baseHip)) / Math.max(0.6, Math.cos(baseHip + baseKnee)));
      seg(hip, 0, R * 0.25, 0, 0, -upper, 0, thick * 1.25, thick * 0.8, hide); // thigh into body
      ell(hip, thick * 1.15, thick * 1.3, thick * 1.25, hide, 0, -upper * 0.18, 0);
      const knee = new THREE.Group(); knee.position.y = -upper; hip.add(knee);
      seg(knee, 0, 0, 0, 0, -lower, 0, thick * 0.78, thick * 0.52, dark);
      const fl = footLen ?? Math.max(0.05, L * 0.055);
      ell(knee, thick * 0.95, footH / 2, fl * 0.62, dark, 0, -lower, -fl * 0.28); // foot
      for (let tI = -1; tI <= 1; tI++) // toes
        ell(knee, thick * 0.30, footH * 0.36, fl * 0.30, bone, tI * thick * 0.62, -lower - footH * 0.08, -fl * 0.78);
      legs.push({ hip, knee, baseHip, baseKnee });
      return hip;
    };
    if (plan === "quad" || plan === "turtle" || plan === "croc" || plan === "mammal") {
      const hipY = bodyY - R * 0.30;
      const w = R * P.wide * (plan === "croc" ? 0.98 : 0.86);
      const th = Math.max(0.018, R * (F === "duckbill" ? 0.34 : 0.38)) * (baby ? 1.15 : 1);
      const splay = plan === "croc" ? 0.55 : plan === "turtle" ? 0.30 : 0.05;
      const frontK = F === "duckbill" ? 0.72 : 1; // hadrosaur forelimbs shorter/slimmer
      legAt(-w, -torsoLen * 0.34, hipY * frontK + (1 - frontK) * hipY, th * (F === "duckbill" ? 0.72 : 1), 0.05, -0.08, -splay);
      legAt(w, -torsoLen * 0.34, hipY, th * (F === "duckbill" ? 0.72 : 1), 0.05, -0.08, splay);
      legAt(-w, torsoLen * 0.36, hipY, th * 1.12, 0.14, -0.20, -splay);
      legAt(w, torsoLen * 0.36, hipY, th * 1.12, 0.14, -0.20, splay);
    } else if (plan !== "fish") {
      const hipY = bodyY - R * 0.25;
      const th = Math.max(0.014, R * (plan === "bird" ? 0.16 : plan === "pterosaur" ? 0.30 : 0.42));
      const bend = plan === "bird" ? 0.30 : F === "rex" ? 0.16 : 0.40; // rex legs columnar under hips
      legAt(-R * 0.52, torsoLen * 0.16, hipY, th, bend, -bend * 1.45);
      legAt(R * 0.52, torsoLen * 0.16, hipY, th, bend, -bend * 1.45);
    }

    // --- Arms (theropods/bipeds) + wings (pterosaur/bird), jointed ---
    let wings = null;
    if (biped) {
      const armLen = L * (F === "rex" ? 0.055 : F === "raptor" ? 0.13 : 0.11);
      for (const sx of [-1, 1]) {
        const sh = [sx * R * 0.72, -R * 0.15, -torsoLen * 0.36];
        const el = [sx * R * 0.92, -R * 0.15 - armLen * 0.55, -torsoLen * 0.36 - armLen * 0.25];
        const ha = [sx * R * 0.88, el[1] - armLen * 0.35, el[2] - armLen * 0.55];
        seg(body, ...sh, ...el, R * 0.20, R * 0.14, hide);
        seg(body, ...el, ...ha, R * 0.13, R * 0.08, dark);
        if (F === "crest-beak" || F === "raptor") // feathered arm fan
          ell(body, 0.02, armLen * 0.42, armLen * 0.62, accent, sx * R * 0.98, el[1] - armLen * 0.1, el[2] + armLen * 0.25);
      }
    }
    if (F === "wings" || F === "wings-small") {
      wings = [];
      const span = L * (F === "wings" ? 0.86 : 0.78); // per wing; azhdarchid ~10 m total
      for (const sx of [-1, 1]) {
        const w = new THREE.Group(); w.position.set(sx * R * 0.7, R * 0.55, -torsoLen * 0.22); body.add(w);
        seg(w, 0, 0, 0, sx * span * 0.45, span * 0.05, span * 0.06, R * 0.22, R * 0.13, hide); // arm
        seg(w, sx * span * 0.45, span * 0.05, span * 0.06, sx * span, 0, span * 0.20, R * 0.12, R * 0.04, dark); // finger
        const mem = ell(w, span * 0.30, 0.016, L * 0.17, accent, sx * span * 0.30, -0.01, L * 0.10);
        mem.rotation.y = sx * -0.18;
        const mem2 = ell(w, span * 0.27, 0.013, L * 0.11, accent, sx * span * 0.72, -0.01, L * 0.13);
        mem2.rotation.y = sx * -0.30;
        wings.push(w);
      }
    }

    // --- Neck + head: one continuous tapered neck, head at its end ---
    const headSpec = {
      duckbill:   { y: 0.34, z: 0.60, hs: 0.30 },  // y/z in H / torsoLen units rel. body
      frill:      { y: -0.02, z: 0.60, hs: 0.34 }, "frill-long": { y: -0.02, z: 0.60, hs: 0.34 },
      "frill-small": { y: 0.04, z: 0.58, hs: 0.36 },
      "armor-club": { y: -0.10, z: 0.58, hs: 0.34 },
      dome:       { y: 0.34, z: 0.50, hs: 0.44 }, beak: { y: 0.32, z: 0.54, hs: 0.30 },
      ostrich:    { y: 0.52, z: 0.50, hs: 0.24 }, "crest-beak": { y: 0.40, z: 0.54, hs: 0.28 },
      rex:        { y: 0.46, z: 0.54, hs: 0.42 }, // head up above hips raptor: { y: 0.34, z: 0.56, hs: 0.32 },
      wings:      { y: 0.50, z: 0.52, hs: 0.26 }, "wings-small": { y: 0.38, z: 0.56, hs: 0.34 },
      snout:      { y: -0.06, z: 0.62, hs: 0.34 }, "snout-fish": { y: 0.02, z: 0.58, hs: 0.36 },
      shell:      { y: 0.10, z: 0.62, hs: 0.34 }, ears: { y: 0.30, z: 0.56, hs: 0.42 },
    }[F] || { y: 0.25, z: 0.56, hs: 0.32 };
    const neckBase = [0, R * 0.42, -torsoLen * 0.40];
    const headPos = [0, H * headSpec.y * neckK + R * 0.2, -torsoLen * headSpec.z - L * 0.05 * neckK];
    const neck = new THREE.Group(); neck.position.set(...neckBase); body.add(neck);
    const rel = [headPos[0] - neckBase[0], headPos[1] - neckBase[1], headPos[2] - neckBase[2]];
    const hs = Math.max(0.03, R * headSpec.hs * 2.1 * headK);
    seg(neck, 0, -R * 0.35, torsoLen * 0.10, rel[0], rel[1], rel[2] + hs * 0.55,
        R * 0.66, hs * 0.74, hide); // thick base buried in chest, tapers to skull
    const head = new THREE.Group(); head.position.set(...rel); neck.add(head);
    ell(head, hs * 0.78, hs * 0.85, hs * 1.18, hide, 0, 0, 0); // skull
    for (const sx of [-1, 1])
      ell(head, hs * 0.105, hs * 0.105, hs * 0.105, eyeM, sx * hs * 0.62, hs * 0.16, -hs * 0.60);
    if (F === "duckbill") { // broad flat bill, nasal bump — Edmontosaurus
      ell(head, hs * 1.05, hs * 0.36, hs * 1.25, accent, 0, -hs * 0.30, -hs * 1.70);
      ell(head, hs * 0.55, hs * 0.42, hs * 0.7, hide, 0, hs * 0.38, -hs * 0.85);
      ell(head, hs * 0.62, hs * 0.30, hs * 0.9, dark, 0, -hs * 0.72, -hs * 1.25); // jaw
    } else if (F === "frill" || F === "frill-long" || F === "frill-small") {
      const fr = F === "frill-long" ? 1.95 : F === "frill" ? 1.70 : 1.10;
      const disc = ell(head, hs * fr * 0.78, hs * fr, hs * 0.20, accent, 0, hs * 0.62, hs * 0.95);
      disc.rotation.x = 0.28;
      if (F !== "frill-small") for (const sx of [-1, 1])
        cone(head, hs * 0.19, hs * 2.2, bone, sx * hs * 0.52, hs * 0.72, -hs * 0.85, -1.12, sx * 0.10);
      cone(head, hs * 0.40, hs * 1.05, bone, 0, -hs * 0.30, -hs * 1.35, -Math.PI / 2.15);
    } else if (F === "armor-club") {
      ell(head, hs * 1.05, hs * 0.62, hs * 0.95, dark, 0, -hs * 0.28, -hs * 1.0); // wide low skull
      for (let i = 0; i < 6; i++) for (const sx of [-0.62, -0.21, 0.21, 0.62]) // armor scutes
        ell(body, L * 0.035, L * 0.022, L * 0.045, accent,
          sx * R * 1.35, R * (0.92 - Math.abs(sx) * 0.55), -torsoLen * 0.42 + i * torsoLen * 0.17);
      for (const sx of [-1, 1]) cone(body, L * 0.03, L * 0.09, bone, sx * R * 1.42, R * 0.35, -torsoLen * 0.30, 0, sx * 1.25);
    } else if (F === "rex" || F === "raptor") {
      ell(head, hs * 0.72, hs * 0.62, hs * 1.55, hide, 0, -hs * 0.12, -hs * 1.45); // snout
      ell(head, hs * 0.60, hs * 0.30, hs * 1.35, dark, 0, -hs * 0.78, -hs * 1.30); // jaw
      for (let i = 0; i < 6; i++)
        cone(head, hs * 0.09, hs * 0.40, bone, (i % 2 ? 1 : -1) * hs * 0.40, -hs * 0.62, -hs * (0.75 + i * 0.38), Math.PI);
      if (F === "raptor") { ell(body, R * 0.72, R * 0.30, torsoLen * 0.42, accent, 0, R * 0.82, torsoLen * 0.02); // feathered back
        for (const leg of legs) cone(leg.knee, hs * 0.10, hs * 0.55, bone, 0, -0.02, -L * 0.05, -2.2); } // sickle claw
    } else if (F === "dome") {
      ell(head, hs * 0.92, hs * 1.02, hs * 1.0, accent, 0, hs * 0.72, hs * 0.10); // the dome IS the silhouette
      for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2;
        cone(head, hs * 0.10, hs * 0.34, bone, Math.cos(a) * hs * 0.82, hs * 0.30, hs * 0.10 + Math.sin(a) * hs * 0.82, Math.sin(a) * 0.7, -Math.cos(a) * 0.7); }
      cone(head, hs * 0.38, hs * 1.15, bone, 0, -hs * 0.25, -hs * 1.30, -Math.PI / 2.15);
    } else if (F === "ostrich" || F === "crest-beak" || F === "wings" || F === "wings-small" || F === "beak") {
      const bl = F === "wings" ? 3.6 : 1.6;
      cone(head, hs * 0.40, hs * bl, F === "crest-beak" ? accent : bone, 0, -hs * 0.14, -hs * (0.8 + bl * 0.42), -Math.PI / 2.05);
      if (F === "crest-beak") ell(head, hs * 0.30, hs * 0.85, hs * 0.55, accent, 0, hs * 0.95, hs * 0.18);
      if (F === "wings") cone(head, hs * 0.30, hs * 1.5, accent, 0, hs * 0.55, hs * 0.55, 0.85); // azhdarchid crest
    } else if (F === "snout" || F === "snout-fish") {
      ell(head, hs * 0.85, hs * 0.42, hs * 1.9, hide, 0, -hs * 0.18, -hs * 1.85);
      ell(head, hs * 0.72, hs * 0.26, hs * 1.6, dark, 0, -hs * 0.58, -hs * 1.65);
      if (plan === "croc") for (let i = 0; i < 6; i++)
        ell(body, R * 0.55, R * 0.16, L * 0.035, dark, 0, R * 0.88, -torsoLen * 0.40 + i * torsoLen * 0.16);
      if (plan === "fish") ell(body, 0.018, L * 0.09, L * 0.16, accent, 0, R * 1.05, torsoLen * 0.05); // dorsal fin
    } else if (F === "shell") {
      ell(body, R * 1.14, R * 0.88, torsoLen * 0.58, accent, 0, R * 0.42, 0); // domed shell
      ell(body, R * 0.92, R * 0.30, torsoLen * 0.46, dark, 0, R * 0.92, 0);
    } else if (F === "ears") {
      ell(head, hs * 0.52, hs * 0.45, hs * 0.85, accent, 0, -hs * 0.30, -hs * 1.05); // snout
      for (const sx of [-1, 1]) cone(head, hs * 0.36, hs * 0.95, accent, sx * hs * 0.52, hs * 0.88, 0, 0, sx * -0.25);
      ell(tail, L * 0.05, L * 0.05, L * 0.10, accent, 0, 0, 0);
    }
    return { group: g, body, neck, head, tail, legs, wings, scale: sc };
  }
  _triceratopsModel(age, seed) {
    const scale = age === "adult" ? 1 : age === "juvenile" ? 0.55 : 0.28;
    const g = new THREE.Group();
    const M = (c, r = 0.92) => new THREE.MeshStandardMaterial({ color: c, roughness: r, flatShading: false });
    const hide = M(age === "baby" ? 0x8a7a5c : 0x77694f), hideDk = M(0x5f5340),
      belly = M(0x9a8a6c), hornMat = M(0xd8cdb4, 0.6), frillMat = M(0x86754f);
    const add = (parent, geo, mat, x, y, z, sx=1, sy=1, sz=1) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z);
      m.scale.set(sx, sy, sz); m.castShadow = true; parent.add(m); return m;
    };
    // Body: barrel torso, shoulder hump, hips. Front is local -Z.
    const body = new THREE.Group(); body.position.y = 1.72; g.add(body);
    add(body, new THREE.SphereGeometry(1.55, 16, 12), hide, 0, 0, 0.25, 0.92, 0.88, 1.55);
    add(body, new THREE.SphereGeometry(1.25, 14, 10), hide, 0, 0.22, -1.15, 0.95, 0.9, 1.0); // shoulders
    add(body, new THREE.SphereGeometry(1.3, 14, 10), belly, 0, -0.55, 0.3, 0.85, 0.7, 1.4);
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
      add(hip, new THREE.CylinderGeometry(0.34, 0.26, 1.05, 14), hide, 0, -0.5, 0);
      const knee = new THREE.Group(); knee.position.y = -1.0; hip.add(knee);
      add(knee, new THREE.CylinderGeometry(0.24, 0.20, 0.62, 14), hideDk, 0, -0.28, 0);
      add(knee, new THREE.CylinderGeometry(0.27, 0.30, 0.18, 10), hideDk, 0, -0.46, -0.03);
      for (let t = -1; t <= 1; t++)
        add(knee, new THREE.SphereGeometry(0.09, 8, 6), hornMat, t * 0.16, -0.50, -0.22);
      legs.push({ hip, knee });
    }
    // Head: skull, beak, solid frill with epoccipitals, horns by age.
    const neck = new THREE.Group(); neck.position.set(0, 1.95, -2.15); g.add(neck);
    { // thick neck buried in the shoulder mass, tapering to the skull
      const nm = add(neck, new THREE.CylinderGeometry(0.52, 0.85, 1.7, 12), hide, 0, -0.18, 0.55);
      nm.rotation.x = Math.PI / 2.35;
    }
    const head = new THREE.Group(); neck.add(head);
    add(head, new THREE.SphereGeometry(0.62, 14, 10), hide, 0, 0, -0.25, 0.82, 0.9, 1.25);
    const beak = add(head, new THREE.ConeGeometry(0.30, 0.72, 8), hornMat, 0, -0.28, -1.05);
    beak.rotation.x = -Math.PI / 1.85;
    add(head, new THREE.SphereGeometry(0.42, 16, 12), hideDk, 0, -0.48, -0.55, 0.72, 0.42, 1.05); // jaw
    for (const sx of [-1, 1]) {
      add(head, new THREE.SphereGeometry(0.075, 8, 6), M(0x1c1712, 0.4), sx * 0.42, 0.18, -0.62); // eye
      add(head, new THREE.ConeGeometry(0.13, 0.34, 7), hideDk, sx * 0.55, -0.22, -0.28).rotation.z = sx * 1.9; // cheek horn
    }
    const frillScale = age === "adult" ? 1.14 : age === "juvenile" ? 0.88 : 0.68;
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
    // Distant herds think at 1/3 rate (dt scaled): 153 animals of brain
    // + gait math every frame is mobile CPU spent where nobody can see.
    this._faunaFrame = (this._faunaFrame || 0) + 1;
    for (const herd of this.herds) {
      const far = (herd.playerDist ?? 999) > 150;
      if (far && (this._faunaFrame + (herd._phaseOff ??= Math.floor(Math.random() * 3))) % 3) continue;
      this._updateHerd(herd, far ? dt * 3 : dt);
    }
    const n = this._nearestHerd(); this.herd = n?.herd || this.herds[0];
    if (n && n.d < 65) this._markGuide(n.herd.species, "seen");
    if (n && n.d < 80 && this.weather.state === "rain" && (this.weather.intensity || 0) > 0.35)
      this._completeTask("rain-watch");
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
  // Nearest dry bank beside a drink point: ground just above water level,
  // searched in rings; cached per herd/target.
  _bankPoint(herd, target) {
    const key = target[0] + "," + target[1];
    if (herd._bankKey === key) return herd._bank;
    const wl = this.heightfield.waterLevel;
    let best = null, bestScore = 1e9;
    for (let r = 0; r <= 90; r += 6) {
      const n = r === 0 ? 1 : 16;
      for (let i = 0; i < n; i++) {
        const a = i / n * Math.PI * 2;
        const x = target[0] + Math.cos(a) * r, z = target[1] + Math.sin(a) * r;
        const h = this.heightfield.heightAt(x, z);
        if (h < wl + 0.05 || h > wl + 2.6) continue;
        const score = r + Math.abs(h - (wl + 0.55)) * 14;
        if (score < bestScore) { bestScore = score; best = [x, z]; }
      }
      if (best && r > 24) break;
    }
    herd._bankKey = key; herd._bank = best || target;
    return herd._bank;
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
    const visDist = Math.min(340, Math.max(110, (sp.len || 4) * 30));
    const visible = playerDist < visDist && !nightHidden;
    for (const m of herd.members) if (m.group.visible !== visible) m.group.visible = visible;
    const shadow = playerDist < 120;
    if (herd._shadow !== shadow) { herd._shadow = shadow;
      for (const m of herd.members) m.group.traverse(o => { if (o.isMesh) o.castShadow = shadow; }); }
    const sleepingHerd = herd.behavior === "rest" || herd.behavior === "roost";
    const alarmR = (sp.alarm || 20) * (sleepingHerd ? 0.45 : 1); // sleep is deep: close approach wakes
    const threat = playerDist < alarmR || (playerDist < alarmR * 1.7 && Math.abs(p.speed) > 6)
      || (sp.predator && playerDist < 65); // predators notice you first
    herd.alarm = THREE.MathUtils.clamp(herd.alarm + (threat ? dt * (sleepingHerd ? 0.5 : 1.8) : -dt * 0.3), 0, 1);
    // Anchor = the group's place for this phase. It ambles there at a
    // purposeful pace and then stops; members travel in formation while it
    // moves and feed/rest/socialise once it arrives (engine-entities
    // stepGroup). No orbiting slots, no heading chase: that was the
    // mindless spinning Akito saw in hc00009.
    // Drink: the anchor stops at the BANK (dry ground beside the water),
    // never in the river. Evening rest is on land. Intent is legible:
    // walk to bank -> stand -> head down; walk to rest -> settle.
    let tx = target[0], tz = target[1];
    if (herd.behavior === "drink" && !sp.aquatic) {
      const bk = this._bankPoint(herd, target);
      tx = bk[0]; tz = bk[1];
    }
    const dx = tx - herd.center.x, dz = tz - herd.center.z;
    const dist = Math.hypot(dx, dz);
    let anchorMoving = false;
    if (herd.behavior === "soar") {
      // Fly place to place: route between home points; on arrival pick
      // the next point (graze/drink/nest/rest) and head there.
      if (dist < 26) {
        const pts = [herd.home.graze, herd.home.drink, herd.home.nest, herd.home.rest].filter(Boolean);
        herd._soarIdx = ((herd._soarIdx || 0) + 1) % pts.length;
        herd._soarTarget = pts[herd._soarIdx];
      }
      const st = herd._soarTarget || target;
      const sdx = st[0] - herd.center.x, sdz = st[1] - herd.center.z;
      const sd = Math.hypot(sdx, sdz) || 1;
      const step = (sp.speed || 2.4) * 2.1 * dt;
      herd.center.x += sdx / sd * Math.min(step, sd);
      herd.center.z += sdz / sd * Math.min(step, sd);
      anchorMoving = true;
    } else if (dist > Math.max(4, (sp.len || 4) * (herd.behavior === "drink" ? 0.7 : 1.3)) && herd.alarm < 0.45) {
      const step = (sp.speed || 1.25) * 0.55 * dt;
      let nx = herd.center.x + dx / dist * step, nz = herd.center.z + dz / dist * step;
      // Route around deep water instead of through it (land species).
      if (!sp.aquatic && this.heightfield.heightAt(nx, nz) < this.heightfield.waterLevel - 0.35) {
        const px2 = -dz / dist, pz2 = dx / dist;
        const cands = [[px2, pz2], [-px2, -pz2]].map(([ax, az]) =>
          [herd.center.x + ax * step * 1.6, herd.center.z + az * step * 1.6]);
        const ok = cands.filter(([cx2, cz2]) =>
          this.heightfield.heightAt(cx2, cz2) >= this.heightfield.waterLevel - 0.35)
          .sort((a, b) => Math.hypot(tx - a[0], tz - a[1]) - Math.hypot(tx - b[0], tz - b[1]))[0];
        if (ok) { nx = ok[0]; nz = ok[1]; } else { nx = herd.center.x; nz = herd.center.z; }
      }
      anchorMoving = Math.hypot(nx - herd.center.x, nz - herd.center.z) > 0.001;
      herd.center.x = nx; herd.center.z = nz;
    }
    stepGroup(herd.members, { dt, behavior: herd.behavior, anchor: herd.center,
      anchorMoving, player: { x: p.pos.x, z: p.pos.z }, alarm: herd.alarm, sp,
      waterPoint: { x: target[0], z: target[1] },
      terrain: { heightAt: (x, z) => this.heightfield.heightAt(x, z),
                 waterLevel: this.heightfield.waterLevel } });
    if (sp.flock) {
      const flying = herd.behavior === "soar";
      const hx = Math.sin(herd._flockHeading || 0), hz = Math.cos(herd._flockHeading || 0);
      if (anchorMoving) herd._flockHeading = Math.atan2(-dx, -dz); // front -Z
      herd.members.forEach((m, i) => {
        if (flying) { // loose V trailing the leader, each bird its own line
          const back = i * 3.4, side = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 2.6;
          m.pos.x = herd.center.x + hx * back - hz * side; // behind leader
          m.pos.z = herd.center.z + hz * back + hx * side;
          m.heading = herd._flockHeading || 0; m.speed = 6;
        } else { // perched cluster: fixed scattered spots, still
          const a = i * 2.399, r = 1.5 + (i % 4) * 1.6;
          m.pos.x = herd.center.x + Math.cos(a) * r;
          m.pos.z = herd.center.z + Math.sin(a) * r;
          m.speed = 0;
        }
      });
    }
    if (herd.species === "gar") {
      // Gar swim only in water, horizontal — never on land, never bobbing
      // through grass. Any member over shallow/land is pulled back to
      // the nearest deep-enough water toward the school center.
      for (const m of herd.members) {
        if (this.heightfield.heightAt(m.pos.x, m.pos.z) > this.heightfield.waterLevel - 0.45) {
          let best = null;
          for (let r = 4; r <= 70 && !best; r += 4)
            for (let i = 0; i < 16; i++) {
              const a = i / 16 * Math.PI * 2;
              const x = herd.center.x + Math.cos(a) * r, z = herd.center.z + Math.sin(a) * r;
              if (this.heightfield.heightAt(x, z) < this.heightfield.waterLevel - 0.6) { best = [x, z]; break; }
            }
          if (best) { m.pos.x = best[0]; m.pos.z = best[1]; }
        }
        m.body.rotation.x = 0; m.body.rotation.z = 0;
      }
    }
    if (sp.flee && herd.alarm > 0.55) { // settle where the bolt took them
      herd.center.x = herd.members.reduce((a, m) => a + m.pos.x, 0) / herd.members.length;
      herd.center.z = herd.members.reduce((a, m) => a + m.pos.z, 0) / herd.members.length;
    }
    const t = performance.now() / 1000;
    for (const m of herd.members) {
      const gy = this.heightfield.heightAt(m.pos.x, m.pos.z);
      let alt = 0;
      if (sp.soar && herd.behavior === "soar") alt = 52;
      else if (sp.flock && herd.behavior === "soar") alt = 16;
      else if (sp.flock) alt = 0; // perched on the ground, still — never hovering
      else if (herd.species === "gar")
        alt = (this.heightfield.waterLevel - gy - 0.28)
          + Math.max(0, Math.sin(t * 1.4 + m.phaseSeed * 3)) ** 3 * 0.55;
      else if (herd.species === "borealosuchus" && herd.behavior === "drink")
        alt = Math.max(-0.10, this.heightfield.waterLevel - gy - 0.30);
      if (!sp.aquatic && !sp.soar && !sp.flock) alt = Math.max(0, alt);
      m.group.position.set(m.pos.x, gy + alt, m.pos.z);
      { const sd = ((this.clock.day - 1) % 7) / 6; // nest-season growth
        const g = m.age === "baby" ? 1 + sd * 0.45 : m.age === "juvenile" ? 1 + sd * 0.20 : 1;
        m.group.scale.setScalar(m.scale * g); }
      if (m.wings) { const flying = herd.behavior === "soar";
        const flap = flying ? Math.sin(t * (sp.soar ? 1.1 : 7) + m.phaseSeed) * (sp.soar ? 0.10 : 0.65)
        : 1.15; // folded when perched/roosting/on ground — no floating flap
        m.wings[0].rotation.z = flap; m.wings[1].rotation.z = -flap; }
      m.group.rotation.y = m.heading;
      // Legs move only when the animal actually moves, at a stride rate
      // set by body size; a feeding animal stands with legs still.
      // Species gait (research silhouettes): stride rate, swing, sway,
      // head bob, rest settle — each animal walks like itself, body
      // stable, weight shift subtle. Diagonal pairs for quadrupeds.
      const gait = GAITS[herd.species] || GAITS._default;
      // Gait synced to actual ground covered (Akito: legs sometimes
      // don't move while walking): displacement drives stride phase
      // and swing amplitude, whatever the brain's nominal speed says.
      const disp = m._prevPos ? Math.hypot(m.pos.x - m._prevPos.x, m.pos.z - m._prevPos.z) : 0;
      m._prevPos = { x: m.pos.x, z: m.pos.z };
      const groundSpeed = dt > 0 ? disp / dt : 0;
      const effSpeed = Math.max(m.speed || 0, groundSpeed);
      const sf = Math.min(1, effSpeed / Math.max(0.4, (sp.speed || 1.4) * 0.8));
      const strideLen = Math.max(0.45, (sp.len || 4) * m.scale * 0.42);
      m.phase += (disp / strideLen) * Math.PI * gait.stride * 0.85
        + dt * (m.turning ? gait.stride * 0.55 : 0); // stepping while turning
      // Apex presence: rex footfalls thump through the ground nearby.
      if (herd.species === "tyrannosaurus" && effSpeed > 0.3 && playerDist < 90) {
        const stepIdx = Math.floor(m.phase / Math.PI);
        if (m._lastStep !== stepIdx) { m._lastStep = stepIdx;
          this.audio?.thump?.(Math.max(0.15, 1 - playerDist / 90)); }
      }
      const amp = gait.swing * sf + (m.turning ? 0.10 : 0);
      const offs = m.legs.length === 4 ? [0, Math.PI, Math.PI, 0] : [0, Math.PI];
      const sleeping = (m.state === "rest" || herd.behavior === "rest" || herd.behavior === "roost")
        && m.speed < 0.4 && herd.alarm < 0.3 && !sp.aquatic && !sp.flock;
      m._sleepAmt = lerp(m._sleepAmt || 0, sleeping ? 1 : 0, Math.min(1, dt * 0.8));
      const slp = m._sleepAmt;
      m.legs.forEach((leg, li) => {
        const ph = m.phase + (offs[li] ?? 0);
        leg.hip.rotation.x = (leg.baseHip || 0) + Math.sin(ph) * amp * (1 - slp) + slp * 0.85; // folded under
        leg.knee.rotation.x = (leg.baseKnee || 0)
          + Math.max(0, -Math.cos(ph - 0.5)) * amp * gait.knee * (1 - slp) - slp * 1.5;
      });
      m.body.rotation.z = Math.sin(m.phase) * gait.sway * sf;   // weight shift
      m.body.rotation.x = Math.sin(m.phase * 2) * gait.pitch * sf;
      m.body.position.x = Math.sin(m.phase) * gait.sway * 0.35 * m.scale * sf;
      // Head: brain decides chew/scan/display; chewing adds a small bob,
      // scans look around (or at you), flicks are ear/head micro-motion.
      m.headDown = lerp(m.headDown, Math.max(-0.2, Math.min(1, m.headTarget || 0)), Math.min(1, dt * 1.6));
      const chewBob = m.state === "chew" ? Math.sin(t * 2.1 + m.phaseSeed * 3) * 0.03 * m.headDown
        : m.state === "drink" ? Math.sin(t * 0.9 + m.phaseSeed * 3) * 0.012 : 0; // tiny sip movement
      // Front is -Z: negative rotation.x lowers the head to graze/drink.
      m.neck.rotation.x = -m.headDown * 0.60 - slp * 0.55 + herd.alarm * 0.08 + chewBob * (1 - slp)
        + Math.sin(m.phase * 2) * gait.headBob * sf;
      m.head.rotation.y = ((m.lookYaw || 0) + (m.flick || 0) * Math.sin(t * 21 + m.phaseSeed) * 0.16) * (1 - slp)
        + slp * 0.7; // head turned aside, resting
      m.tail.rotation.y = Math.sin(t * (0.65 + m.speed * 0.45) + m.phaseSeed * 2)
        * (0.13 + Math.min(0.18, m.speed * 0.07)) * (1 - slp * 0.9);
      m.body.position.y = m.bodyY + Math.sin(t * (slp > 0.5 ? 0.45 : 0.9) + m.phaseSeed) * 0.016 * m.scale
        + Math.abs(Math.sin(m.phase)) * gait.bob * sf * m.scale
        - slp * (sp.h || 2) * 0.34 * m.scale; // lying down: body lowered, legs folded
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
    this.updateGearVisibility?.();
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
    this.updateGearVisibility();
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
        else if (this.hud?.campOpen?.()) this.closeView("camp");
        else if (this._mapOpen) this.closeView("map");
        return;
      }
      if (/^(TEXTAREA|INPUT)$/.test(e.target?.tagName || "")) return; // typing notes
      if (e.code.startsWith("Arrow")) e.preventDefault();
      if (e.code === "KeyV") this.resetLook();
      if ((this.binoculars || this.cameraView) && (e.code === "Equal"))
        this.binoculars ? this.setBinocZoom(1) : this.setCamZoom(1);
      if ((this.binoculars || this.cameraView) && (e.code === "Minus"))
        this.binoculars ? this.setBinocZoom(-1) : this.setCamZoom(-1);
      this.keys.add(e.code); if (e.code === "KeyC" && !e.repeat) this.setCrouch(!this.player.crouch);
      if (e.code === "KeyL" && !e.repeat) this.toggleLamp();
      if (e.code === "KeyR" && !e.repeat && !this.cameraView && !this.binoculars)
        this.setRunToggle(!this.player.runToggle); // R = Run, tap again to walk
      if (this.cameraView && (e.code === "Space" || e.code === "Enter") && !e.repeat) {
        e.preventDefault(); this.capturePhoto(); // shutter, never jump
      } else if (e.code === "Space" && !e.repeat) { e.preventDefault(); this.jump(); }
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
      if (e.pointerType === "touch" && e.clientX < innerWidth * 0.45 && !this.joy.active && !this.binoculars && !this.cameraView) {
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
        if (this.binoculars || this.cameraView) {
          const zoom = dir => this.binoculars ? this.setBinocZoom(dir) : this.setCamZoom(dir);
          if (this._pinchD > 0 && d > this._pinchD * 1.25) { zoom(1); this._pinchD = d; }
          else if (this._pinchD > 0 && d < this._pinchD * 0.8) { zoom(-1); this._pinchD = d; }
        } else {
          if (this._pinchD > 0) this.camDist = THREE.MathUtils.clamp((this.camDist || 11) * this._pinchD / Math.max(20, d), 5, 26);
          this._pinchD = d;
        }
        return;
      }
      if (this.joy.active && e.pointerId === this.joy.id) {
        let dx = (e.clientX - this.joy.ox) / 48, dy = (e.clientY - this.joy.oy) / 48;
        const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
        this.joy.x = dx; this.joy.y = dy;
        const knob = stick?.querySelector(".terra-stick-knob");
        if (knob) knob.style.transform = `translate(${dx * 34}px, ${dy * 34}px)`;
      } else if (e.pointerId === this.look.id) {
        const sens = (this.binoculars || this.cameraView) ? 0.0052 * this.camera.fov / 58 : 0.0052;
        this.camYaw -= (e.clientX - this.look.lx) * sens;
        this.lookTimer = (this.binoculars || this.cameraView) ? 999 : 3.5; // no ease-back while glassing/aiming
        this.pitchOffset = THREE.MathUtils.clamp((this.pitchOffset || 0) + (e.clientY - this.look.ly) * sens * 0.8,
          this.binoculars ? -0.9 : -0.55, this.binoculars ? 1.0 : 0.85);
        this.look.lx = e.clientX; this.look.ly = e.clientY;
      }
    });
    canvas.addEventListener("pointerdown", e => {
      this._tapStart = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
    });
    canvas.addEventListener("pointerup", e => {
      const ts = this._tapStart; this._tapStart = null;
      if (!ts || ts.id !== e.pointerId) return;
      if (performance.now() - ts.t > 650) return; // slow phones: a tap is still a tap
      if (Math.hypot(e.clientX - ts.x, e.clientY - ts.y) > 16) return;
      if (this.binoculars || this.cameraView || this.customizing) return;
      // Tap a dinosaur to learn more: raycast visible herd models.
      const ndc = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1,
        -(e.clientY / innerHeight) * 2 + 1);
      const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, this.camera);
      // Animals first, always: a contextual prompt (nest/fossil/cave) must
      // never swallow a click meant for an animal (Akito at the mounds).
      // Generous ray-sphere per animal so small species and babies are
      // tappable, not just exact-mesh hits.
      const ro = ray.ray.origin, rd = ray.ray.direction;
      let best = null, bestD = 1e9;
      const testAnimal = (herdLike, x, y, z, r) => {
        const ox = x - ro.x, oy = y - ro.y, oz = z - ro.z;
        const along = ox * rd.x + oy * rd.y + oz * rd.z;
        if (along < 1.5 || along > 220 || along >= bestD) return;
        const px = ro.x + rd.x * along - x, py = ro.y + rd.y * along - y,
              pz = ro.z + rd.z * along - z;
        if (px * px + py * py + pz * pz < r * r) { bestD = along; best = herdLike; }
      };
      for (const herd of this.herds || []) {
        if ((herd.playerDist || 999) > 220) continue;
        const sp = herd.sp || {};
        for (const m of herd.members) {
          if (!m.group.visible) continue;
          const r = Math.max(1.3, (sp.len || 4) * (m.scale || 1) * 0.55);
          testAnimal(herd, m.pos.x, this.heightfield.heightAt(m.pos.x, m.pos.z) + (sp.h || 2) * (m.scale || 1) * 0.5, m.pos.z, r);
        }
      }
      for (const h of this._hatchlings || []) {
        if (!h.group.visible) continue;
        testAnimal({ species: h.sp, members: [{ age: "baby" }], label: SPECIES[h.sp]?.name },
          h.x, this.heightfield.heightAt(h.x, h.z) + 0.45, h.z, 2.3);
      }
      if (best) { this.openSpeciesCard(best); return; }
      // Tap anything else alive: flora registry + bird flock, ray-sphere.
      const origin = ray.ray.origin, dir = ray.ray.direction;
      let hit = null, hitD = 1e9;
      const testSpot = (kind, x, y, z, r) => {
        const ox = x - origin.x, oy = y - origin.y, oz = z - origin.z;
        const along = ox * dir.x + oy * dir.y + oz * dir.z;
        if (along < 2 || along > 190) return;
        const px = origin.x + dir.x * along - x, py = origin.y + dir.y * along - y,
              pz = origin.z + dir.z * along - z;
        if (px * px + py * py + pz * pz < r * r && along < hitD) { hitD = along; hit = kind; }
      };
      for (const f of this.floraSpots || []) {
        if (Math.abs(f.x - this.player.pos.x) > 200 || Math.abs(f.z - this.player.pos.z) > 200) continue;
        testSpot(f.kind, f.x, f.y, f.z, f.r);
      }
      const perch = this._sl?.perch;
      if (perch) testSpot("birds", perch.x, this.heightfield.heightAt(perch.x, perch.z) + 1.2, perch.z, 6);
      if (hit) this.openFloraCard(hit, hitD);
    });
    const end = e => {
      this._pointers.delete(e.pointerId); this._pinchD = 0;
      if (e.pointerId === this.joy.id) { this.joy.active = false; this.joy.x = this.joy.y = 0; if (stick) stick.hidden = true; }
      if (e.pointerId === this.look.id) this.look.id = null;
    };
    canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end);
    addEventListener("pointerup", end); addEventListener("pointercancel", end); // release over HUD still clears
    addEventListener("blur", () => this.clearInputState());
    canvas.addEventListener("wheel", e => {
      if (this.binoculars) this.binocWheel(e.deltaY * (e.ctrlKey ? 6 : 1));
      else if (this.cameraView) this.camWheel(e.deltaY * (e.ctrlKey ? 6 : 1));
      else this.camDist = THREE.MathUtils.clamp((this.camDist || 11) + Math.sign(e.deltaY) * 1.6, 5, 26);
    }, { passive: true });
    this.camDist = 11;
    this.hud?.onBinocZoom?.(dir => this.setBinocZoom(dir));
    this.hud?.onCamZoom?.(dir => this.setCamZoom(dir));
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
      if (n?.herd?.species) this._markGuide(n.herd.species, "sketched");
      this._completeTask("sketch-animal", true);
      this._verbMsg = `Sketched in your journal: ${n?.herd.label || "Triceratops"} — tap Journal to read it`;
    }
    else if (it.id === "fossil") this._verbMsg = "Sketched in the journal: ribcage, seven ribs, no skull in reach of the light";
    else if (it.id === "nesting") { this._verbMsg = this._nestSeasonText(); this._completeTask("find-nest", true); }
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
    p.pos.y = (p.water === "swim" ? this.heightfield.waterLevel - 0.30 : h) + (p.jumpY || 0);
    p.group.position.copy(p.pos);
    p.group.rotation.x = p.water === "swim" ? -1.18 : 0; // prone: head/arms front (-Z), feet trail (+Z)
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
    const panelOpen = this.customizing || this.binoculars || this.cameraView || this._mapOpen ||
      this.hud?.journalOpen?.() || this.hud?.inventoryOpen?.() || this.hud?.controlsOpen?.() ||
      this.hud?.campOpen?.() || this.hud?.speciesCardOpen?.();
    const mag = panelOpen ? 0 : Math.min(1, Math.hypot(strafe, fwd)); // reading/aiming = stand still
    const viewHeading = this.camYaw + Math.PI; // direction camera looks
    const moveX = Math.sin(viewHeading) * fwd - Math.cos(viewHeading) * strafe;
    const moveZ = Math.cos(viewHeading) * fwd + Math.sin(viewHeading) * strafe;
    const hasMove = mag > 0.08;
    if (hasMove) {
      const desired = Math.atan2(moveX, moveZ);
      p.heading = angleLerp(p.heading, desired, Math.min(1, dt * 9)); // smooth turn-to-move
    }
    // Running is always explicit: Shift held, R toggled, or the Run
    // button toggled. W alone walks; a full thumbstick push walks too.
    const shiftRun = k.has("ShiftLeft") || k.has("ShiftRight");
    const run = shiftRun || p.runToggle;
    this._running = run && mag > 0.08; this._shiftRun = shiftRun && mag > 0.08;
    if (run && hasMove && p.crouch) this.setCrouch(false); // push to run = stand up
    const crouching = p.crouch && p.water !== "swim";
    const baseSpeed = this.binoculars ? 1.6 : crouching ? 2.0 : run ? 8.2 : 3.8; // walk reads as walking; run is deliberate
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
      // Breaststroke (Akito: limbs looked backwards): body prone facing
      // travel, head above water, BOTH arms reach forward together then
      // sweep out and back; legs trail behind with a frog kick — knees
      // draw up splayed, then snap straight together. Model front is
      // local -Z, so NEGATIVE arm rotation.x reaches forward overhead.
      const c = (moving ? p.walkCycle * 0.85 : p.idleT * 1.1);
      const reach = 0.5 + 0.5 * Math.sin(c);        // 1 = arms extended front
      const sweep = Math.max(0, Math.cos(c));       // pull phase
      const armX = -(0.55 + reach * 2.05);          // front reach -> sweep back
      P.armL.rotation.x = armX; P.armR.rotation.x = armX;
      P.armL.rotation.z = -0.12 - sweep * 0.85;     // hands sweep wide
      P.armR.rotation.z = 0.12 + sweep * 0.85;
      const elb = 0.25 + (1 - reach) * 1.15;        // elbows fold on recovery
      P.elbowL.rotation.x = elb; P.elbowR.rotation.x = elb;
      const kick = 0.5 + 0.5 * Math.sin(c - 0.9);   // legs lag the arm pull
      P.legL.rotation.x = 0.12 + kick * 0.38;       // thighs draw up behind
      P.legR.rotation.x = 0.12 + kick * 0.38;
      P.legL.rotation.z = -kick * 0.55;             // frog splay...
      P.legR.rotation.z = kick * 0.55;
      P.kneeL.rotation.x = -(0.15 + kick * 1.25);   // ...knees bent, then snap straight
      P.kneeR.rotation.x = -(0.15 + kick * 1.25);
      P.torso.rotation.x = 0.06; P.torso.rotation.y = 0; P.hips.rotation.y = 0;
      P.hips.position.y = 0.98; P.head.rotation.x = 0.72; // face clear of water
    } else {
      P.legL.rotation.x = sw - cr * 0.85; P.legR.rotation.x = sw2 - cr * 0.55;
      P.legL.rotation.z = 0; P.legR.rotation.z = 0;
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
    if (k.has("BracketLeft")) lookPitch -= 1; // [ look up (compact keyboards; drag also pitches)
    if (k.has("BracketRight")) lookPitch += 1; // ] look down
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
        // Landscape: options panel occupies the left, so frame the explorer
        // large on the right by aiming the camera left of them.
        const landscape = innerWidth > innerHeight;
        const dist = landscape ? 2.65 : 3.4;
        const rightX = -Math.cos(fh), rightZ = Math.sin(fh); // screen-right in world space
        const shift = landscape ? Math.min(1.05, innerWidth / innerHeight * 0.42) : 0;
        this.camera.position.set(p.pos.x + Math.sin(fh) * dist, p.pos.y + 1.5, p.pos.z + Math.cos(fh) * dist);
        this.camera.lookAt(p.pos.x + rightX * shift, p.pos.y + 0.98, p.pos.z + rightZ * shift);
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
      else if (this._toastQueue?.length) {
        this._verbMsg = this._toastQueue.shift(); this._verbMsgT = 5; verb = this._verbMsg;
      }
      else if (this._nearestHerd() && this._nearestHerd().d < 42) {
        const n = this._nearestHerd();
        verb = n.herd.alarm > 0.5
          ? (n.herd.sp?.predator ? `The ${n.herd.sp.name} is watching you — back away slowly`
             : n.herd.sp?.flee ? `The ${n.herd.sp.name} group is about to bolt — freeze, or back off`
             : "It has turned to face you — back away slowly")
          : `${n.herd.sp?.name || n.herd.label} — ${behaviorWord(n.herd)} · Click or tap it to learn more`;
        this._interactable = { id: "triceratops", label: `✎ Sketch ${n.herd.sp?.name || "animal"}` };
      }
      else if (this.fossilPos && Math.hypot(p.pos.x - this.fossilPos.x, p.pos.z - this.fossilPos.z) < 7) {
        verb = "A great ribcage in cave earth — sketch it for your journal";
        this._interactable = { id: "fossil", label: "✎ Sketch fossil bed" };
      } else if ((this.world.habitats || []).some(hb => hb.kind === "nesting" &&
               Math.hypot(p.pos.x - hb.x, p.pos.z - hb.z) < 22)) {
        const baby = (this._hatchlings || []).filter(h => h.group.visible)
          .sort((a, b) => Math.hypot(a.x - p.pos.x, a.z - p.pos.z) -
                          Math.hypot(b.x - p.pos.x, b.z - p.pos.z))[0];
        verb = baby && Math.hypot(baby.x - p.pos.x, baby.z - p.pos.z) < 34
          ? `Baby ${SPECIES[baby.sp]?.name || "dinosaur"} at the egg mounds — click or tap it to learn more · tread softly`
          : "Egg mounds on the sandy levee. Tread softly";
        this._interactable = { id: "nesting", label: "🥚 Examine nest" };
      } else if (this.cave && !this.inCave &&
               Math.hypot(p.pos.x - this.cave.x, p.pos.z - (this.cave.entranceZ ?? this.cave.z + 23)) < 13) {
        verb = this.lampOn ? "The Bone Cave — lamp lit, mind the dark" : "A cave mouth, dark inside. Your lamp will open it up";
        this._interactable = { id: "cave", label: this.lampOn ? "✦ Lamp off" : "✦ Light lamp" };
      }
      if (!verb && this._trackPts && this._nearestHerd()?.d > 60) {
        // Near fresh prints? Point along the sign toward the herd.
        this._trackCheckT = (this._trackCheckT || 0) - dt;
        if (this._trackCheckT <= 0) {
          this._trackCheckT = 0.6;
          this._nearTrack = this._trackPts.some(t => Math.hypot(t.x - p.pos.x, t.z - p.pos.z) < 5);
        }
        if (this._nearTrack) {
          this._completeTask("follow-tracks", true);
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
      if (this._running) states.push(this._shiftRun && !p.runToggle
        ? "Running — release Shift to walk" : "Running — tap Run (R) to walk");
      else if (p.runToggle) states.push("Run is on — tap Run (R) to walk");
      if (this.lampOn) states.push("Lamp on");
      const stateText = states.join(" · ");
      if (stateText !== this._stateText) { this._stateText = stateText; this.hud.setState?.(stateText); }
      this.hud.setInteract?.(this._interactable?.label || null);
    }
  }

  _updateSky() {
    const t = this.clock.time, { elevation, azimuth } = sunAngles(t);
    const sky = skyAt(elevation);
    const cloud = this.weather?.cloud || 0;
    const grey = new THREE.Color(elevation < -0.05 ? 0x27334a : 0x8fa3b5);
    if (this.skyMat.uniforms) { this.skyMat.uniforms.top.value.copy(sky.top).lerp(grey, cloud * 0.75);
    this.skyMat.uniforms.hor.value.copy(sky.hor).lerp(grey, cloud * 0.65); } else this.skyMat.color.copy(sky.top);
    this.scene.fog.color.copy(sky.fog).lerp(grey, cloud * 0.7);
    const riverFog = this.weather?.riverFog || 0, haze = this.weather?.haze || 0;
    const flash = (this.weather?.flash || 0) * (1 - (this.caveDark || 0));
    this.scene.fog.near = (elevation < -0.05 ? 90 : 180) * (1 - cloud * 0.45) * (1 - riverFog * 0.55);
    this.scene.fog.far = (elevation < -0.05 ? 780 : 1150) * (1 - cloud * 0.42) * (1 - riverFog * 0.52) * (1 - haze * 0.22);
    if (riverFog > 0.02) this.scene.fog.color.lerp(new THREE.Color(0xe4ecec), riverFog * 0.55);
    if (haze > 0.02) this.scene.fog.color.lerp(new THREE.Color(0xeeddba), haze * 0.4);
    if (flash > 0.02) {
      if (this.skyMat.uniforms) { this.skyMat.uniforms.top.value.lerp(new THREE.Color(0xcdd9f2), flash * 0.75);
      this.skyMat.uniforms.hor.value.lerp(new THREE.Color(0xe6edfb), flash * 0.85); }
      this.scene.fog.color.lerp(new THREE.Color(0xdfe8f8), flash * 0.7);
    }
    const p = this.player.pos;
    const sunDir = new THREE.Vector3(Math.cos(azimuth) * 0.85, Math.max(elevation, -0.4), Math.sin(azimuth) * 0.55).normalize();
    this.sun.position.copy(p).addScaledVector(sunDir, 320);
    this.sun.target.position.copy(p);
    // Inside the cave, daylight dies with depth: near-black without the
    // lamp, only a faint spill near the entrance.
    const dark = this.caveDark || 0, keep = 1 - dark * 0.985;
    this.sun.color.copy(sky.sun); this.sun.intensity = sky.si * keep * (1 - cloud * 0.72);
    this.sun.castShadow = elevation > 0.02 && dark < 0.6;
    this.hemi.color.copy(sky.hor); this.hemi.intensity = sky.hi * keep * (1 - cloud * 0.35) + dark * 0.012 + flash * 2.6 * keep;
    this.moon.intensity = (elevation < -0.08 ? 1.4 : elevation < 0.05 ? 0.45 : 0) * keep; // blue-silver moonlight
    if (dark > 0.02) {
      this.scene.fog.color.copy(sky.fog).lerp(new THREE.Color(0x050403), dark);
      this.scene.fog.near = lerp(this.scene.fog.near, 4, dark);
      this.scene.fog.far = lerp(this.scene.fog.far, 60, dark);
    }
    this.moon.position.set(p.x - sunDir.x * 300, p.y + 260, p.z - sunDir.z * 300);
    this.starMat.opacity = THREE.MathUtils.clamp((-elevation - 0.02) * 3.4, 0, 1) * (1 - cloud * 0.92);
    this._updateMeteor(this.starMat.opacity, dark);
    const c = this.camera.position;
    this.sunBall.position.copy(c).addScaledVector(sunDir, 2200);
    this.sunBall.visible = elevation > -0.12 && dark < 0.5;
    this.sunBall.material.color.copy(sky.sun);
    this.moonBall.position.set(c.x - sunDir.x * 2200, c.y + Math.max(0.25, -elevation) * 1500, c.z - sunDir.z * 2200);
    this.moonBall.visible = elevation < 0.12 && dark < 0.5;
    if (this.waterMat.uniforms) this.waterMat.uniforms.color.value.copy(sky.top).lerp(new THREE.Color(0x1d4e63), 0.55);
    if (this.hud) {
      this.hud.setClock(this.clock.phase, formatTime(t), this.clock.day);
      this.hud.setHeading(THREE.MathUtils.radToDeg(Math.atan2(Math.sin(this.player.heading), -Math.cos(this.player.heading)))); // bearing: N=-z, E=+x
    }
  }

  start() {
    if (this._safariPlain) { this.resize(); this.renderer.render(this.scene, this.camera); this._safariDiag();
      setTimeout(() => this._safariDiag(), 2500); }
    this._last = performance.now(); this._frames = 0; this._fpsT = 0; this.fps = 0;
    const loop = now => {
      requestAnimationFrame(loop);
      const dt = THREE.MathUtils.clamp((now - this._last) / 1000, 0, 0.05); this._last = now; this._frameDt = dt;
      this.clock.update(dt);
      this._updatePlayer(dt);
      this._visitT = (this._visitT || 0) - dt;
      if (this._visitT <= 0) { this._visitT = 1.2; this._markVisited(); if (this._mapOpen) this._drawMap();
        const wd = this.heightfield.waterDistAt(this.player.pos.x, this.player.pos.z);
        this.audio.update({ phase: this.clock.phase, caveDark: this.caveDark || 0,
          waterNear: Math.max(0, 1 - wd / 90) * 0.09, rain: this.weather.intensity, gust: this.weather.gust }); }
      // Footsteps synced to stride phase; surface from biome/water/cave.
      { const p = this.player, stride = Math.floor(p.walkCycle / Math.PI);
        if (stride !== this._lastStride && Math.abs(p.speed) > 0.4 && p.grounded) {
          this._lastStride = stride;
          const surf = p.water !== "dry" ? "water" : (this.caveDark || 0) > 0.3 ? "cave"
            : this.heightfield.biomeAt(p.pos.x, p.pos.z);
          this.audio.footstep(surf === "floodplain" || surf === "woodland" || surf === "riparian" ? "forest" : surf,
            Math.abs(p.speed) > 6);
        } }
      // Dinosaur calls: nearest herd per species within its audible range,
      // weighted toward close animals but never the same species twice in a
      // row when another is in earshot — so the valley does not sound like
      // one animal booming. Spatialized; species key picks the voice.
      this._audioCallT = (this._audioCallT ?? 4) - dt;
      if (this._audioCallT <= 0) {
        this._audioCallT = 4 + Math.random() * 7;
        const bySpecies = new Map();
        for (const h of this.herds || []) {
          if (!h.sp?.call) continue;
          const range = (h.sp.len || 4) >= 6 ? 620 : (h.sp.len || 4) >= 3 ? 340 : 210;
          if ((h.playerDist ?? 999) > range) continue;
          const cur = bySpecies.get(h.species);
          if (!cur || h.playerDist < cur.playerDist) bySpecies.set(h.species, h);
        }
        let cands = [...bySpecies.values()];
        if (cands.length > 1) cands = cands.filter(h => h.species !== this._lastCallSpecies);
        if (cands.length) {
          let total = 0; const weights = cands.map(h => { const w = 1 / (35 + (h.playerDist || 999)); total += w; return w; });
          let r = Math.random() * total, h = cands[cands.length - 1];
          for (let i = 0; i < cands.length; i++) { r -= weights[i]; if (r <= 0) { h = cands[i]; break; } }
          this._lastCallSpecies = h.species;
          const dx = h.center.x - this.player.pos.x, dz = h.center.z - this.player.pos.z;
          const d = Math.max(1, Math.hypot(dx, dz));
          const view = this.camYaw + Math.PI;
          const pan = Math.max(-1, Math.min(1, (dx * -Math.cos(view) + dz * Math.sin(view)) / d * -1));
          this.audio.call(h.sp.call, d, pan, h.sp.len || 4, h.species);
          if (h.species === "tyrannosaurus" && this.audio.running && !this.audio.muted)
            this._completeTask("hear-rex");
        }
      }
      // Big-animal footfalls when a large animal walks nearby.
      this._footfallT = (this._footfallT ?? 1) - dt;
      if (this._footfallT <= 0) {
        this._footfallT = 0.9;
        for (const h of this.herds || []) {
          if ((h.sp?.len || 0) < 6 || (h.playerDist ?? 999) > 85) continue;
          const moving = h.members.some(m => m.speed > 0.25);
          if (moving) { // footfall pitch by bulk: rex deepest, others higher/quieter
            const f = h.species === "tyrannosaurus" ? 40 : Math.max(52, 96 - (h.sp.len || 6) * 4);
            this.audio.thump(Math.min(0.65, 20 / Math.max(14, h.playerDist)), 0, f); break; }
        }
      }
      this._updateWeather(dt); this._updateNestSeason(dt);
      this._updateFauna(dt); this._updateSmallLife(dt);
      this._updateSky();
      if (this.waterMat.uniforms) this.waterMat.uniforms.t.value += dt;
      this._saveTimer += dt;
      if (this._saveTimer > 8) { this._saveTimer = 0; this.save(); }
      const renderT0 = performance.now();
      this.renderer.render(this.scene, this.camera);
      this._glWatchdog();
      // Adaptive resolution: measured frame time steps pixel ratio
      // down when the GPU is behind, back up when there is headroom.
      // iPhone 16 Pro and Moto G Play both stay readable and smooth
      // instead of one fixed setting serving neither.
      this._frameMs = (this._frameMs || 16) * 0.92 + (performance.now() - renderT0 + dt * 1000 * 0.25) * 0.08;
      this._adaptT = (this._adaptT || 0) + dt;
      if (this._adaptT > 2.5 && !this._glStep) {
        this._adaptT = 0;
        const cap = this.quality?.pixelRatio || 2;
        const cur = this.renderer.getPixelRatio();
        if (this._frameMs > 26 && cur > 0.75) {
          this.renderer.setPixelRatio(Math.max(0.75, cur * 0.82)); this.resize();
        } else if (this._frameMs < 13 && cur < cap) {
          this.renderer.setPixelRatio(Math.min(cap, cur * 1.12)); this.resize();
        }
      }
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
      weather: { ...this.weather }, seasonDay: ((this.clock.day - 1) % 7) + 1,
      guide: Object.keys(this.fieldGuide || {}).length, tasks: { ...(this.tasks || {}) }, journalNew: this.journalNew || 0, lastPhoto: this.lastPhoto || null, running: !!this._running, camp: this.camp, flowers: this._flowerCount, flowerPatches: this._flowerPatches,
      player: { x: +this.player.pos.x.toFixed(1), y: +this.player.pos.y.toFixed(1), z: +this.player.pos.z.toFixed(1),
        heading: +this.player.heading.toFixed(3), speed: +this.player.speed.toFixed(2),
        water: this.player.water, waterDepth: +(this.player.waterDepth || 0).toFixed(2), grade: +(this.player.grade || 0).toFixed(2), blocked: !!this.player.blocked },
      camYaw: +this.camYaw.toFixed(3), lamp: !!this.lampOn,
      inCave: !!this.inCave, equipped: this.equipped, binoculars: !!this.binoculars, cameraView: !!this.cameraView, crouch: !!this.player.crouch, runToggle: !!this.player.runToggle, customizing: !!this.customizing, herd: this.herd ? { behavior: this.herd.behavior, alarm: +this.herd.alarm.toFixed(2), members: this.herd.members.length, center: { x: Math.round(this.herd.center.x), z: Math.round(this.herd.center.z) }, playerDist: Math.round(this.herd.playerDist || 0) } : null,
      herds: (this.herds || []).map(h => ({ label: h.label, members: h.members.length, behavior: h.behavior,
        center: { x: Math.round(h.center.x), z: Math.round(h.center.z) }, playerDist: Math.round(h.playerDist || 0),
        visible: h.members[0]?.group.visible })), mapOpen: !!this._mapOpen,
      facing: { groupRotY: +this.player.group.rotation.y.toFixed(3), heading: +this.player.heading.toFixed(3) }, appearance: this.appearance, photos: (this.photos || []).length, grounded: !!this.player.grounded, jumpY: +(this.player.jumpY || 0).toFixed(2), caveDark: +(this.caveDark || 0).toFixed(2),
      biome: this.heightfield.biomeAt(this.player.pos.x, this.player.pos.z), vegetation: this.vegCounts,
      quality: this.quality, frameMs: +(this._frameMs || 0).toFixed(1), pixelRatio: this.renderer.getPixelRatio(), gl: this._glInfo, glSample: this._glSample || null, glOk: !!this._glOk };
  }
}

export function createEngine(opts) { return new Engine(opts); }
export { Clock, phaseForTime, formatTime, Heightfield, riverCenterX };
