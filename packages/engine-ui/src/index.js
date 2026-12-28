// Minimal HUD shell: clock/phase chip, compass, contextual verb prompt, joystick.
// Mobile screen real estate is precious — display only what is necessary.
export function createHud(root) {
  root.insertAdjacentHTML("beforeend", `
    <div class="terra-hud" aria-live="polite">
      <div class="terra-clock"><span class="terra-phase">Morning</span><span class="terra-time">7:30 AM</span><span class="terra-day">Day 1</span></div>
      <div class="terra-compass"><span class="terra-needle">▲</span><span class="terra-heading">N</span></div>
      <div class="terra-verb" hidden></div>
      <div class="terra-saved" aria-hidden="true"></div>
      <button class="terra-lamp" type="button" aria-pressed="false" aria-label="Toggle lamp (L)">Lamp</button>
      <div class="terra-actions">
        <button class="terra-act terra-interact" type="button" hidden>Use</button>
        <button class="terra-act terra-jump" type="button" aria-label="Jump">Jump</button>
        <button class="terra-act terra-run" type="button" aria-pressed="false">Run</button>
        <button class="terra-act terra-crouch" type="button" aria-pressed="false">Crouch</button>
      </div>
    </div>
    <div class="terra-hotbar" role="toolbar" aria-label="Gear"></div>
    <button class="terra-inv-btn" type="button" aria-label="Inventory (I)">Gear</button>
    <div class="terra-panel terra-inventory" hidden></div>
    <div class="terra-panel terra-journal" hidden></div>
    <div class="terra-binoc" hidden></div>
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
    lampBtn: q(".terra-lamp"),
    jumpBtn: q(".terra-jump"), runBtn: q(".terra-run"),
    crouchBtn: q(".terra-crouch"), interactBtn: q(".terra-interact"),
    setRun(on) { const b = q(".terra-run"); b.classList.toggle("on", !!on); b.setAttribute("aria-pressed", on ? "true" : "false"); },
    setCrouch(on) { const b = q(".terra-crouch"); b.classList.toggle("on", !!on); b.setAttribute("aria-pressed", on ? "true" : "false"); },
    setInteract(show) { q(".terra-interact").hidden = !show; },
    renderHotbar(items, equipped, onPick) {
      const bar = q(".terra-hotbar"); bar.innerHTML = "";
      items.forEach((item, i) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "terra-slot" + (item.id === equipped ? " on" : "");
        b.title = item.name; b.setAttribute("aria-label", item.name);
        b.innerHTML = `<span class="terra-slot-icon">${item.icon || "•"}</span><span class="terra-slot-key">${i + 1}</span>`;
        b.addEventListener("click", () => onPick(item.id));
        bar.appendChild(b);
      });
    },
    renderInventory(items, equipped, onPick) {
      const panel = q(".terra-inventory");
      panel.innerHTML = "<h2>Explorer gear</h2><p class='terra-panel-sub'>Unlimited carry, for now. Tap to equip and use.</p>" +
        items.map(item => `<button type="button" class="terra-inv-item${item.id === equipped ? " on" : ""}" data-id="${item.id}">
          <span class="terra-slot-icon">${item.icon || "•"}</span>
          <span><b>${item.name}</b><small>${item.description || ""}</small></span></button>`).join("");
      panel.querySelectorAll(".terra-inv-item").forEach(b =>
        b.addEventListener("click", () => { onPick(b.dataset.id); panel.hidden = true; }));
    },
    toggleInventory() { const p = q(".terra-inventory"); p.hidden = !p.hidden; },
    toggleJournal(notes, photos, onNotes) {
      const panel = q(".terra-journal");
      if (!panel.hidden) { panel.hidden = true; return; }
      panel.innerHTML = `<h2>Field journal</h2>
        <textarea class="terra-notes" rows="6" placeholder="Write what you saw… (dictation later)"></textarea>
        <div class="terra-photos">${(photos || []).map(ph =>
          `<figure><img alt="Field photograph" src="${ph.img}"><figcaption>${ph.label}</figcaption></figure>`).join("") ||
          "<p class='terra-panel-sub'>No photographs yet. Equip the camera and press P.</p>"}</div>
        <button type="button" class="terra-panel-close">Close</button>`;
      const ta = panel.querySelector(".terra-notes");
      ta.value = notes || "";
      ta.addEventListener("input", () => onNotes(ta.value));
      panel.querySelector(".terra-panel-close").addEventListener("click", () => { panel.hidden = true; });
      panel.hidden = false;
    },
    setBinoculars(on) { q(".terra-binoc").hidden = !on; },
    setLamp(on) { const b = q(".terra-lamp"); b.classList.toggle("on", !!on);
      b.setAttribute("aria-pressed", on ? "true" : "false"); b.textContent = on ? "Lamp on" : "Lamp"; },
  };
  q(".terra-inv-btn").addEventListener("click", () => hud.toggleInventory());
  return hud;
}
