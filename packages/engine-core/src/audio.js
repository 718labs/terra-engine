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
    const ctx = this.ctx = new AC();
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
  update({ phase, caveDark, waterNear, rain }) {
    if (!this.ctx) return;
    this.phase = phase; this.caveDark = caveDark || 0;
    const t = this.ctx.currentTime;
    this.verbGain.gain.linearRampToValueAtTime(0.05 + this.caveDark * 0.85, t + 0.6);
    this.windGain.gain.linearRampToValueAtTime((phase === "night" ? 0.022 : 0.038) * (1 - this.caveDark * 0.8), t + 1);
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
  thump(vol = 0.5, pan = 0) { // big-animal footfall / knockdown
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(64, t);
    o.frequency.exponentialRampToValueAtTime(34, t + 0.22);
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
  // Spatialized dinosaur call. dist meters, pan -1..1, size ~length m.
  call(type, dist, pan, size = 4) {
    if (!this.ctx || this.muted || !type) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const vol = Math.min(0.85, Math.max(size * 14, 55) / Math.max(18, dist)) * 0.55; // small species audible up close
    if (vol < 0.008) return;
    const out = this._out(pan, 0.65);
    const tone = (f0, f1, dur, type2, v, delay = 0) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type2; o.frequency.setValueAtTime(f0, t + delay);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + delay + dur);
      g.gain.setValueAtTime(0, t + delay);
      g.gain.linearRampToValueAtTime(v, t + delay + dur * 0.25);
      g.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur);
      o.connect(g).connect(out); o.start(t + delay); o.stop(t + delay + dur + 0.05);
      return o;
    };
    // Distinct voices by anatomy/size (inference, RESEARCH.md):
    // ceratopsian grunt, hadrosaur crest honk, rex infrasound,
    // raptor hiss, small chirp/trill/bark, croc bellow, azhdarchid croak.
    if (type === "grunt" || type === "softgrunt") { // ceratopsian/turtle: short nasal pulses
      const f = type === "grunt" ? 92 : 140, v = type === "grunt" ? vol : vol * 0.5;
      for (let i = 0; i < 3; i++) {
        tone(f, f * 0.78, 0.32, "triangle", v, i * 0.42);
        tone(f * 2.1, f * 1.7, 0.24, "sine", v * 0.4, i * 0.42);
      }
    } else if (type === "bark") { // pachycephalosaurus: sharp bark-chirp
      tone(620, 380, 0.16, "square", vol * 0.28);
      tone(740, 460, 0.14, "square", vol * 0.24, 0.22);
    } else if (type === "croak") { // azhdarchid: dry bill-clatter croak
      for (let i = 0; i < 4; i++) tone(240 - i * 25, 170 - i * 18, 0.13, "sawtooth", vol * 0.30, i * 0.19);
    } else if (type === "bellow") { // borealosuchus: croc bellow
      tone(52, 40, 1.5, "sine", vol);
      tone(104, 82, 1.2, "triangle", vol * 0.45, 0.1);
      tone(48, 38, 1.1, "sine", vol * 0.8, 1.7);
    } else if (type === "boom" || type === "groan") { // closed-mouth boom
      const f = type === "boom" ? 58 : 74;
      tone(f, f * 0.72, 1.7, "sine", vol);
      tone(f * 2.02, f * 1.5, 1.4, "sine", vol * 0.35);
      tone(f, f * 0.8, 1.2, "sine", vol * 0.7, 1.9);
    } else if (type === "rumble") { // rex: infrasonic-leaning + breath
      tone(38, 27, 2.6, "sine", vol * 1.15);
      tone(76, 55, 2.2, "triangle", vol * 0.4);
      const src = this._src(this.noiseBuf), f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = "lowpass"; f.frequency.value = 240;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol * 0.35, t + 0.7);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.6);
      src.connect(f).connect(g).connect(out); src.start(t, Math.random()); src.stop(t + 2.7);
    } else if (type === "honk") { // hadrosaur crest resonance guess
      const o = tone(196, 147, 1.15, "sawtooth", vol * 0.30);
      tone(392, 294, 1.0, "sine", vol * 0.5);
      tone(588, 441, 0.8, "sine", vol * 0.22);
    } else if (type === "hiss") {
      const src = this._src(this.noiseBuf), f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = "highpass"; f.frequency.value = 2600;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol * 0.5, t + 0.18);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      src.connect(f).connect(g).connect(out); src.start(t, Math.random()); src.stop(t + 1);
      tone(880, 620, 0.5, "square", vol * 0.10, 0.35);
    } else if (type === "trill") {
      for (let i = 0; i < 5; i++) tone(1500 - i * 90, 1250 - i * 90, 0.14, "sine", vol * 0.45, i * 0.17);
    } else { // chirp
      tone(1150, 820, 0.22, "sine", vol * 0.5);
      tone(1250, 900, 0.2, "sine", vol * 0.4, 0.3);
    }
  }
}
