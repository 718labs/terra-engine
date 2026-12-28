// Terra Engine clock: a living day. Pure logic, no renderer imports (headless-testable).
export const PHASES = ["dawn", "morning", "noon", "afternoon", "dusk", "night"];

export function phaseForTime(t) {
  // t: fraction of day 0..1 (0 = midnight, 0.25 = 06:00, 0.5 = noon)
  const h = ((t % 1) + 1) % 1 * 24;
  if (h >= 5 && h < 7.5) return "dawn";
  if (h >= 7.5 && h < 11) return "morning";
  if (h >= 11 && h < 14) return "noon";
  if (h >= 14 && h < 17.5) return "afternoon";
  if (h >= 17.5 && h < 19.5) return "dusk";
  return "night";
}

export function formatTime(t) {
  const h24 = ((t % 1) + 1) % 1 * 24;
  let h = Math.floor(h24), m = Math.floor((h24 - h) * 60);
  const suffix = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, "0")} ${suffix}`;
}

// Sun elevation -1..1 and azimuth; sunrise ~06:00, sunset ~18:00.
export function sunAngles(t) {
  const a = (((t % 1) + 1) % 1 - 0.25) * Math.PI * 2; // 0 at sunrise
  return { elevation: Math.sin(a), azimuth: a };
}

export class Clock {
  constructor({ dayLengthMinutes = 20, startTime = 0.32, speed = 1 } = {}) {
    this.dayLengthSeconds = dayLengthMinutes * 60;
    this.time = startTime; this.day = 1; this.speed = speed;
    this.phase = phaseForTime(this.time);
    this.listeners = { phase: [], day: [] };
  }
  onPhaseChange(fn) { this.listeners.phase.push(fn); }
  onDayChange(fn) { this.listeners.day.push(fn); }
  update(dtSeconds) {
    // Step in small increments so accelerated clocks still fire every phase.
    let remaining = (dtSeconds * this.speed) / this.dayLengthSeconds;
    while (remaining > 0) {
      const step = Math.min(remaining, 0.01);
      this.time += step; remaining -= step;
      while (this.time >= 1) { this.time -= 1; this.day++; this.listeners.day.forEach(f => f(this.day)); }
      const p = phaseForTime(this.time);
      if (p !== this.phase) { const old = this.phase; this.phase = p; this.listeners.phase.forEach(f => f(p, old)); }
    }
  }
  serialize() { return { time: this.time, day: this.day }; }
  restore(s) { if (!s) return; this.time = s.time ?? this.time; this.day = s.day ?? 1; this.phase = phaseForTime(this.time); }
}
