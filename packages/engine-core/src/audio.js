// Procedural Web Audio soundscape — no audio files. Safari/PWA policy:
// creation/resume must happen inside a user gesture, and the context can
// later be suspended/interrupted, so start() is retryable on every tap
// until state is "running" (never a one-chance unlock). Mute persisted.
// Dinosaur vocalization is inference: living archosaurs (birds,
// crocodylians) use closed-mouth low-frequency booms; hadrosaur
// crest resonance and rex infrasonic rumble are labelled guesses
// in RESEARCH.md. Footsteps/wind/water/insects are generic nature.
export class TerraAudio {
  constructor(onState = null) {
    this.ctx = null; this.muted = false; this.onState = onState;
    try { this.muted = localStorage.getItem("terra-muted") === "1"; } catch {}
    this.phase = "morning"; this.caveDark = 0; this._chirpT = 2;
  }
  get state() { return this.ctx?.state || "unavailable"; }
  get running() { return this.state === "running"; }
  _notify() { try { this.onState?.(this.state, this.muted); } catch {} }
  // Call from any user gesture. Safe to call repeatedly: creates once,
  // resumes whenever suspended/interrupted, resolves true only when the
  // context is actually running so the UI banner can stay up until then.
  async start() {
    if (!this.ctx) this._create();
    if (!this.ctx) { this._notify(); return false; }
    if (this.ctx.state !== "running") {
      try { await this.ctx.resume(); } catch {}
    }
    if (this.ctx.state === "running") this._unlockBlip();
    this._notify();
    return this.running;
  }
  _unlockBlip() {
    // A near-silent buffer inside the gesture is the reliable iOS unlock.
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
      src.connect(this.ctx.destination); src.start(0);
    } catch {}
  }
  _create() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    // Adopt a context unlocked by the boot page before the world loaded
    // (sound tap must work even if rendering/boot is struggling).
    const ctx = this.ctx = window.__preAudioCtx || new AC();
    window.__preAudioCtx = null;
    ctx.onstatechange = () => this._notify();
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    // Cave echo: generated impulse reverb, wet level by cave depth.
    this.verb = ctx.createConvolver();
    const len = ctx.sampleRate * 2.4, ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
    this.verb.buffer = ir;
    this.verbGain = ctx.createGain(); this.verbGain.gain.value = 0.06;
    this.verb.connect(this.verbGain).connect(this.master);
    this.master.connect(ctx.destination);
    // Shared noise buffer
    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    this.noiseBuf = nb;
    this._wind(); this._water(); this._rain();
    this._notify();
  }
  setMuted(m) {
    this.muted = !!m;
    try { localStorage.setItem("terra-muted", m ? "1" : "0"); } catch {}
    if (this.master) this.master.gain.linearRampToValueAtTime(m ? 0 : 0.85, this.ctx.currentTime + 0.15);
    this._notify();
  }
  _src(buf) { const s = this.ctx.createBufferSource(); s.buffer = buf; return s; }
  _out(pan = 0, verbAmt = 0.25) {
    const ctx = this.ctx, g = ctx.createGain();
    let node = g;
    if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); node = p; }
    node.connect(this.master);
    const send = ctx.createGain(); send.gain.value = verbAmt * (0.25 + this.caveDark);
    g.connect(send); send.connect(this.verb);
    return g;
  }
  _wind() {
    const ctx = this.ctx, src = this._src(this.noiseBuf); src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 420;
    const g = ctx.createGain(); g.gain.value = 0.035;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lfoG = ctx.createGain(); lfoG.gain.value = 0.02;
    lfo.connect(lfoG).connect(g.gain);
    const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.013;
    const lfo2G = ctx.createGain(); lfo2G.gain.value = 180;
    lfo2.connect(lfo2G).connect(f.frequency);
    src.connect(f).connect(g).connect(this.master); src.start(); lfo.start(); lfo2.start();
    this.windGain = g;
  }
  _water() {
    const ctx = this.ctx, src = this._src(this.noiseBuf); src.loop = true; src.playbackRate.value = 0.7;
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 900; f.Q.value = 0.6;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(f).connect(g).connect(this.master); src.start();
    this.waterGain = g;
  }
  _rain() {
    const ctx = this.ctx, src = this._src(this.noiseBuf); src.loop = true; src.playbackRate.value = 1.35;
    const f = ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 1500;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(f).connect(g).connect(this.master); src.start();
    this.rainGain = g;
  }
  // Called ~1/sec by engine: phase ambience + water proximity + cave.
  update({ phase, caveDark, waterNear, rain, gust = 0.25 }) {
    if (!this.ctx) return;
    this.phase = phase; this.caveDark = caveDark || 0;
    const t = this.ctx.currentTime;
    this.verbGain.gain.linearRampToValueAtTime(0.05 + this.caveDark * 0.85, t + 0.6);
    this.windGain.gain.linearRampToValueAtTime((phase === "night" ? 0.02 : 0.03) * (1 - this.caveDark * 0.8) + gust * gust * 0.11 * (1 - this.caveDark), t + 0.8);
    this.waterGain.gain.linearRampToValueAtTime(Math.min(0.09, waterNear || 0), t + 0.8);
    if (this.rainGain) this.rainGain.gain.linearRampToValueAtTime((rain || 0) * 0.11 * (1 - this.caveDark * 0.85), t + 1.2);
    this._chirpT -= 1;
    if (this._chirpT <= 0 && this.caveDark < 0.4) {
      this._chirpT = 2 + Math.random() * 6;
      if (phase === "dawn" || phase === "morning") this._bird();
      else if (phase === "dusk" || phase === "night") this._insect();
      else if (Math.random() < 0.5) this._bird();
    }
  }
  _bird() {
    const ctx = this.ctx, t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    const f0 = 2400 + Math.random() * 2200;
    o.type = "sine"; o.frequency.setValueAtTime(f0, t);
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      o.frequency.exponentialRampToValueAtTime(f0 * (1.15 + Math.random() * 0.3), t + i * 0.16 + 0.07);
      o.frequency.exponentialRampToValueAtTime(f0 * 0.9, t + i * 0.16 + 0.14);
    }
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.028, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + n * 0.16 + 0.1);
    o.connect(g).connect(this._out(Math.random() * 1.6 - 0.8, 0.4));
    o.start(t); o.stop(t + n * 0.16 + 0.15);
  }
  _insect() {
    const ctx = this.ctx, t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "triangle"; o.frequency.value = 4200 + Math.random() * 1400;
    const am = ctx.createOscillator(); am.frequency.value = 22 + Math.random() * 14;
    const amG = ctx.createGain(); amG.gain.value = 0.012;
    g.gain.value = 0.012;
    am.connect(amG).connect(g.gain);
    g.gain.setValueAtTime(0.012, t);
    g.gain.linearRampToValueAtTime(0.0001, t + 1.6);
    o.connect(g).connect(this._out(Math.random() * 1.6 - 0.8, 0.2));
    o.start(t); am.start(t); o.stop(t + 1.7); am.stop(t + 1.7);
  }
  footstep(surface, run) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime, src = this._src(this.noiseBuf);
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    const conf = { water: ["bandpass", 1100, 0.10], swamp: ["lowpass", 500, 0.09],
      forest: ["lowpass", 750, 0.07], badlands: ["highpass", 900, 0.06],
      cave: ["lowpass", 900, 0.10] }[surface] || ["lowpass", 650, 0.065];
    f.type = conf[0]; f.frequency.value = conf[1];
    const g = ctx.createGain();
    g.gain.setValueAtTime(conf[2] * (run ? 1.35 : 1), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (surface === "water" ? 0.28 : 0.13));
    src.connect(f).connect(g).connect(this._out(0, surface === "cave" ? 1.4 : 0.3));
    src.start(t, Math.random()); src.stop(t + 0.35);
    if (surface === "cave") this.thump(0.12, 0); // echo body
  }
  thump(vol = 0.5, pan = 0, freq = 64) { // big-animal footfall / knockdown
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.55, t + 0.22);
    g.gain.setValueAtTime(vol * 0.5, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(g).connect(this._out(pan, 0.5));
    o.start(t); o.stop(t + 0.36);
  }
  splash(pan = 0, vol = 0.4) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime, src = this._src(this.noiseBuf);
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 1300; f.Q.value = 0.5;
    const g = ctx.createGain(); g.gain.setValueAtTime(vol * 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    src.connect(f).connect(g).connect(this._out(pan, 0.4));
    src.start(t, Math.random()); src.stop(t + 0.55);
  }
  // Thunder: crack + rolling rumble, delayed after the flash by distance.
  thunder(delay = 1, strength = 0.7) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const crack = this._src(this.noiseBuf), cf = ctx.createBiquadFilter(), cg = ctx.createGain();
    cf.type = "lowpass"; cf.frequency.setValueAtTime(3200, t);
    cf.frequency.exponentialRampToValueAtTime(220, t + 0.5);
    cg.gain.setValueAtTime(0, t);
    cg.gain.linearRampToValueAtTime(strength * 0.5, t + 0.03);
    cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    crack.connect(cf).connect(cg).connect(this._out((Math.random() - 0.5) * 0.8, 0.9));
    crack.start(t, Math.random()); crack.stop(t + 0.8);
    for (let i = 0; i < 3; i++) {
      const src = this._src(this.noiseBuf), f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = "lowpass"; f.frequency.value = 130 - i * 25;
      const d0 = t + 0.15 + i * (0.7 + Math.random() * 0.5);
      g.gain.setValueAtTime(0, d0);
      g.gain.linearRampToValueAtTime(strength * (0.55 - i * 0.13), d0 + 0.35);
      g.gain.exponentialRampToValueAtTime(0.0001, d0 + 2.2);
      src.connect(f).connect(g).connect(this._out(0, 1.1));
      src.start(d0, Math.random()); src.stop(d0 + 2.4);
    }
    const o = ctx.createOscillator(), og = ctx.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(48, t);
    o.frequency.exponentialRampToValueAtTime(30, t + 2.4);
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime(strength * 0.4, t + 0.3);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 2.8);
    o.connect(og).connect(this._out(0, 0.8)); o.start(t); o.stop(t + 3);
  }
  // Camera shutter: two mechanical clicks (mirror up, mirror down),
  // bright enough to hear on a phone speaker over wind.
  shutter() {
    if (!this.ctx || this.muted) return false;
    const ctx = this.ctx, t = ctx.currentTime;
    const click = (at, freq, vol) => {
      const src = this._src(this.noiseBuf), f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = "bandpass"; f.frequency.value = freq; f.Q.value = 1.1;
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(vol, at + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
      src.connect(f).connect(g).connect(this._out(0, 0.05));
      src.start(at, Math.random()); src.stop(at + 0.09);
    };
    click(t, 2600, 0.85); click(t + 0.09, 1700, 0.65);
    const o = ctx.createOscillator(), og = ctx.createGain();
    o.type = "square"; o.frequency.setValueAtTime(2100, t);
    o.frequency.exponentialRampToValueAtTime(900, t + 0.05);
    og.gain.setValueAtTime(0.12, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    o.connect(og).connect(this._out(0, 0.05)); o.start(t); o.stop(t + 0.07);
    return true;
  }
  // Spatialized dinosaur call. dist meters, pan -1..1, size ~length m,
  // species = SPECIES key. Voices are deliberately exaggerated and pitched
  // into phone-speaker range (fundamentals mostly 100-2000 Hz with audible
  // harmonics) so species are identifiable by ear; rex stays deepest.
  // Anatomy/size inference only — see RESEARCH.md.
  call(type, dist, pan, size = 4, species = "") {
    if (!this.ctx || this.muted || !type) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const vol = Math.min(0.85, Math.max(size * 14, 115) / Math.max(18, dist)) * 0.6;
    if (vol < 0.01) return;
    const out = this._out(pan, 0.3);
    const tone = (f0, f1, dur, wave, v, delay = 0) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = wave; o.frequency.setValueAtTime(f0, t + delay);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + delay + dur);
      g.gain.setValueAtTime(0, t + delay);
      g.gain.linearRampToValueAtTime(v, t + delay + Math.min(0.05, dur * 0.2));
      g.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur);
      o.connect(g).connect(out); o.start(t + delay); o.stop(t + delay + dur + 0.05);
    };
    const noise = (filterType, freq, dur, v, delay = 0) => {
      const src = this._src(this.noiseBuf), f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = filterType; f.frequency.value = freq;
      g.gain.setValueAtTime(0, t + delay);
      g.gain.linearRampToValueAtTime(v, t + delay + dur * 0.25);
      g.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur);
      src.connect(f).connect(g).connect(out);
      src.start(t + delay, Math.random()); src.stop(t + delay + dur + 0.05);
    };
    switch (species) {
      case "tyrannosaurus": // deepest: infrasonic fundamental + audible harmonics + breath, two swells
        tone(34, 25, 2.8, "sine", vol * 1.25); tone(68, 52, 2.5, "triangle", vol * 0.75);
        tone(102, 80, 2.0, "sine", vol * 0.4); tone(136, 110, 1.5, "sine", vol * 0.18);
        noise("lowpass", 320, 2.6, vol * 0.4);
        tone(30, 23, 1.8, "sine", vol * 0.9, 1.6); tone(60, 47, 1.6, "triangle", vol * 0.5, 1.6);
        return;
      case "edmontosaurus": // crest honk: two-tone, harmonic-rich, answered higher
        tone(330, 255, 0.75, "sawtooth", vol * 0.42); tone(660, 510, 0.7, "sine", vol * 0.5);
        tone(990, 780, 0.55, "sine", vol * 0.22);
        tone(372, 292, 0.65, "sawtooth", vol * 0.36, 0.9); tone(744, 584, 0.6, "sine", vol * 0.42, 0.9);
        return;
      case "triceratops": // three short nasal grunts
        for (let i = 0; i < 3; i++) { tone(152, 116, 0.3, "triangle", vol * 0.95, i * 0.4);
          tone(304, 238, 0.22, "sine", vol * 0.45, i * 0.4); }
        return;
      case "torosaurus": // two slower, deeper grunts
        for (let i = 0; i < 2; i++) { tone(118, 90, 0.45, "triangle", vol, i * 0.62);
          tone(236, 184, 0.34, "sine", vol * 0.45, i * 0.62); }
        return;
      case "ankylosaurus": // one long low groan, detuned pair
        tone(97, 78, 1.7, "triangle", vol * 0.9); tone(103, 83, 1.7, "sine", vol * 0.55);
        tone(194, 160, 1.3, "sine", vol * 0.3);
        return;
      case "borealosuchus": // croc bellow, twice
        tone(70, 55, 1.2, "sine", vol); tone(140, 112, 1.0, "triangle", vol * 0.55, 0.05);
        tone(66, 52, 1.0, "sine", vol * 0.85, 1.45); tone(132, 106, 0.85, "triangle", vol * 0.45, 1.5);
        return;
      case "pachycephalosaurus": // sharp bark-chirp pair
        tone(730, 470, 0.16, "square", vol * 0.4); tone(810, 520, 0.15, "square", vol * 0.36, 0.24);
        return;
      case "anzu": // clucking run into a trill
        for (let i = 0; i < 4; i++) tone(900 - i * 60, 700 - i * 50, 0.1, "square", vol * 0.32, i * 0.16);
        for (let i = 0; i < 4; i++) tone(1350 - i * 110, 1180 - i * 100, 0.12, "sine", vol * 0.4, 0.72 + i * 0.14);
        return;
      case "struthiomimus": // descending whistle trill
        for (let i = 0; i < 6; i++) tone(1750 - i * 115, 1600 - i * 115, 0.13, "sine", vol * 0.5, i * 0.15);
        return;
      case "thescelosaurus": // rapid high chirps
        for (let i = 0; i < 3; i++) tone(1520, 1120, 0.14, "sine", vol * 0.55, i * 0.2);
        return;
      case "leptoceratops": // soft double peep
        tone(960, 720, 0.18, "sine", vol * 0.55); tone(1020, 760, 0.18, "sine", vol * 0.5, 0.3);
        return;
      case "dakotaraptor": // long hiss + bill clicks
        noise("highpass", 3200, 1.1, vol * 0.65);
        for (let i = 0; i < 3; i++) tone(520, 340, 0.07, "square", vol * 0.3, 0.25 + i * 0.28);
        return;
      case "acheroraptor": // short chirp-hiss
        tone(1850, 1350, 0.16, "sine", vol * 0.5); noise("highpass", 3800, 0.45, vol * 0.4, 0.22);
        return;
      case "quetzalcoatlus": // dry croaking clatter
        for (let i = 0; i < 4; i++) tone(345 - i * 28, 225 - i * 20, 0.14, "sawtooth", vol * 0.45, i * 0.2);
        return;
      case "basilemys": // soft low double grunt
        tone(212, 172, 0.3, "triangle", vol * 0.6); tone(200, 164, 0.3, "triangle", vol * 0.5, 0.48);
        return;
      case "alphadon": // tiny squeaks
        tone(2350, 1950, 0.1, "sine", vol * 0.45); tone(2450, 2050, 0.1, "sine", vol * 0.4, 0.2);
        return;
      case "avisaurus": // little song phrase, up then down
        tone(1900, 2450, 0.16, "sine", vol * 0.5); tone(2450, 2050, 0.16, "sine", vol * 0.5, 0.2);
        tone(2050, 1650, 0.22, "sine", vol * 0.45, 0.42);
        return;
    }
    // Fallback by call type for any future species.
    if (type === "hiss") noise("highpass", 3000, 0.9, vol * 0.6);
    else if (type === "honk") { tone(330, 255, 0.8, "sawtooth", vol * 0.4); tone(660, 510, 0.7, "sine", vol * 0.5); }
    else if (type === "trill") for (let i = 0; i < 5; i++) tone(1600 - i * 110, 1450 - i * 110, 0.13, "sine", vol * 0.5, i * 0.16);
    else if (type === "chirp") { tone(1400, 1050, 0.16, "sine", vol * 0.55); tone(1500, 1120, 0.16, "sine", vol * 0.5, 0.26); }
    else { tone(140, 108, 0.5, "triangle", vol * 0.9); tone(280, 220, 0.4, "sine", vol * 0.4); }
  }
}
