// Minimal HUD shell: clock/phase chip, compass, contextual verb prompt, joystick.
// Mobile screen real estate is precious — display only what is necessary.
export function createHud(root) {
  root.insertAdjacentHTML("beforeend", `
    <div class="terra-hud" aria-live="polite">
      <div class="terra-clock"><span class="terra-phase">Morning</span><span class="terra-time">7:30 AM</span><span class="terra-day">Day 1</span></div>
      <div class="terra-compass"><span class="terra-needle">▲</span><span class="terra-heading">N</span></div>
      <div class="terra-verb" hidden></div>
      <div class="terra-saved" aria-hidden="true"></div>
    </div>
    <div class="terra-stick" hidden><div class="terra-stick-base"></div><div class="terra-stick-knob"></div></div>`);
  const q = s => root.querySelector(s);
  const hud = {
    el: q(".terra-hud"),
    setClock(phase, time, day) {
      q(".terra-phase").textContent = phase[0].toUpperCase() + phase.slice(1);
      q(".terra-time").textContent = time;
      q(".terra-day").textContent = "Day " + day;
    },
    setHeading(deg) {
      const dirs = ["N","NE","E","SE","S","SW","W","NW"];
      q(".terra-heading").textContent = dirs[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
      q(".terra-needle").style.transform = `rotate(${-deg}deg)`;
    },
    showVerb(text) { const v = q(".terra-verb"); v.textContent = text; v.hidden = !text; },
    flashSaved() { const s = q(".terra-saved"); s.classList.add("on"); setTimeout(() => s.classList.remove("on"), 900); },
    stick: q(".terra-stick"),
  };
  return hud;
}
