// Minimal HUD shell: clock/phase chip, compass, contextual verb prompt, joystick.
// Mobile screen real estate is precious — display only what is necessary.
// Clarity rule (Dec 28 2026 playtest): a first-timer must know how to move,
// look, and EXIT every mode without being told. Every view/panel therefore
// carries a big labelled ✕ Close button + plain-language exit hint, gear
// buttons carry words (not just icons), and a controls card shows on first
// run and from the persistent ? button.
export function createHud(root) {
  root.insertAdjacentHTML("beforeend", `
    <div class="terra-hud" aria-live="polite">
      <div class="terra-clock"><span class="terra-phase">Morning</span><span class="terra-time">7:30 AM</span><span class="terra-day">Day 1</span></div>
      <div class="terra-compass"><span class="terra-needle">▲</span><span class="terra-heading">N</span></div>
      <div class="terra-verb" hidden></div>
      <div class="terra-state" hidden></div>
      <div class="terra-saved" aria-hidden="true"></div>
      <button class="terra-help-btn" type="button" aria-label="How to play — controls help">?</button>
      <button class="terra-lamp" type="button" aria-pressed="false" aria-label="Toggle lamp (L)">Lamp</button>
      <div class="terra-actions">
        <button class="terra-act terra-interact" type="button" hidden>Use</button>
        <button class="terra-act terra-jump" type="button" aria-label="Jump">Jump</button>
        <button class="terra-act terra-run" type="button" aria-pressed="false">Run</button>
        <button class="terra-act terra-crouch" type="button" aria-pressed="false">Crouch</button>
      </div>
    </div>
    <div class="terra-hotbar" role="toolbar" aria-label="Gear — tap an item to use it, tap it again to put it away"></div>
    <button class="terra-inv-btn" type="button" aria-label="Inventory (I)">Gear</button>
    <div class="terra-backdrop" hidden></div>
    <div class="terra-panel terra-inventory" hidden role="dialog" aria-label="Explorer gear"></div>
    <div class="terra-panel terra-journal" hidden role="dialog" aria-label="Field journal"></div>
    <div class="terra-binoc" hidden>
      <button class="terra-view-close" type="button" data-close="binoculars" aria-label="Exit binoculars">✕ Close</button>
      <div class="terra-view-hint">Binoculars — drag to look around. Tap ✕ Close, or tap Binoculars again, to exit.</div>
    </div>
    <div class="terra-camera-view" hidden>
      <div class="terra-cam-frame" aria-hidden="true"></div>
      <button class="terra-view-close" type="button" data-close="camera" aria-label="Exit camera">✕ Close</button>
      <div class="terra-view-hint">Camera — drag to aim. Tap the shutter to take a photo. Tap ✕ Close, or tap Camera again, to exit.</div>
      <button class="terra-shutter" type="button" aria-label="Take photo">● Photo</button>
    </div>
    <div class="terra-controls" hidden role="dialog" aria-label="How to play">
      <button class="terra-view-close" type="button" data-close="controls" aria-label="Close controls help">✕ Close</button>
      <h2>How to explore</h2>
      <div class="terra-controls-scroll"><ul class="terra-controls-list">
        <li><b>Move</b> — left thumb: touch and drag anywhere on the left side (WASD / arrow keys)</li>
        <li><b>Look around</b> — drag on the right side of the screen (mouse drag)</li>
        <li><b>Zoom</b> — pinch with two fingers (mouse wheel)</li>
        <li><b>Jump / Run / Crouch</b> — the labelled buttons on the right (Space / Shift / C)</li>
        <li><b>Use gear</b> — tap Binoculars, Camera, Lamp or Journal at the bottom (B / P / L / J). <b>Tap the same one again to put it away.</b></li>
        <li><b>Exit any view</b> — tap the ✕ Close button, tap the gear again, or press Esc</li>
        <li><b>Interact</b> — when a prompt appears, tap Use (E)</li>
        <li><b>This help</b> — tap the ? button any time</li>
      </ul>
      <h2>Your gear</h2>
      <ul class="terra-controls-list">
        <li><b>Binoculars</b> — zoom in to scout what's ahead and spot danger from far away. The readout names places in view and how far they are. Drag to look; tap Binoculars again or ✕ Close to exit.</li>
        <li><b>Camera</b> — opens the viewfinder. Drag to aim, tap ● Photo to take a picture. Photos are saved into your Journal with the time and place. Tap Camera again or ✕ Close to exit.</li>
        <li><b>Journal</b> — your field notebook: write notes and see your photos and sketches. Entries stay saved on this device. Tap Journal again or ✕ Close to exit.</li>
        <li><b>Lamp</b> — warm light for caves and night. Tap Lamp again to turn it off. The button and the state chip show when it's on.</li>
        <li><b>Crouch</b> — move slowly and quietly, good for getting close. Tap Crouch again to stand; running or jumping also stands you up.</li>
      </ul>
</div>
      <button type="button" class="terra-panel-close terra-customize-open">Customize your explorer</button>
      <button type="button" class="terra-panel-close terra-controls-ok">Got it — start exploring</button>
    </div>
    <div class="terra-cust-stage" hidden><div class="terra-view-hint terra-cust-hint">Your explorer — drag to rotate. Changes preview live.</div></div>
    <div class="terra-customizer" hidden role="dialog" aria-label="Customize your explorer"></div>
    <div class="terra-stick" hidden><div class="terra-stick-base"></div><div class="terra-stick-knob"></div></div>`);
  const q = s => root.querySelector(s);
  // Engine registers one handler for view exits / shutter; panels can also
  // close themselves so the HUD never traps the player even unwired.
  let closeHandler = null, shutterHandler = null, customizeHandler = null, custHandlers = {};
  const backdrop = q(".terra-backdrop");
  const syncBackdrop = () => {
    backdrop.hidden = q(".terra-inventory").hidden && q(".terra-journal").hidden;
  };
  const closePanel = sel => { q(sel).hidden = true; syncBackdrop(); };
  const requestClose = id => {
    if (closeHandler) closeHandler(id);
    if (id === "journal") closePanel(".terra-journal");
    if (id === "inventory") closePanel(".terra-inventory");
    if (id === "controls") q(".terra-controls").hidden = true;
    if (id === "customizer") { q(".terra-customizer").hidden = true; q(".terra-cust-stage").hidden = true; }
  };
  // Swipe-down-to-close on panels (not while typing in the journal).
  const swipeClose = (el, id) => {
    let y0 = null;
    el.addEventListener("touchstart", e => {
      y0 = e.target.closest("textarea") ? null : e.touches[0].clientY;
    }, { passive: true });
    el.addEventListener("touchend", e => {
      if (y0 != null && e.changedTouches[0].clientY - y0 > 70) requestClose(id);
      y0 = null;
    }, { passive: true });
  };
  swipeClose(q(".terra-inventory"), "inventory");
  swipeClose(q(".terra-journal"), "journal");
  backdrop.addEventListener("click", () => { requestClose("journal"); requestClose("inventory"); });
  root.querySelectorAll("[data-close]").forEach(b =>
    b.addEventListener("click", () => requestClose(b.dataset.close)));
  q(".terra-shutter").addEventListener("click", () => shutterHandler?.());
  q(".terra-controls-ok").addEventListener("click", () => requestClose("controls"));
  { let rx = null;
    const stage = q(".terra-cust-stage");
    stage.addEventListener("pointerdown", e => { rx = e.clientX; stage.setPointerCapture(e.pointerId); });
    stage.addEventListener("pointermove", e => { if (rx != null) { custHandlers.onRotate?.(e.clientX - rx); rx = e.clientX; } });
    stage.addEventListener("pointerup", () => rx = null);
    stage.addEventListener("pointercancel", () => rx = null);
  }
  q(".terra-customize-open").addEventListener("click", () => { q(".terra-controls").hidden = true; customizeHandler?.(); });

  const hud = {
    el: q(".terra-hud"),
    setCloseHandler(fn) { closeHandler = fn; },
    setShutterHandler(fn) { shutterHandler = fn; },
    setCustomizeHandler(fn) { customizeHandler = fn; },
    setState(text) { const el = q(".terra-state"); el.textContent = text || ""; el.hidden = !text; },
    customizerOpen() { return !q(".terra-customizer").hidden; },
    closeCustomizer() { q(".terra-customizer").hidden = true; q(".terra-cust-stage").hidden = true; },
    setCustomizerHandlers(h) { custHandlers = h || {}; },
    // Bottom-sheet picker: category tabs + swatches, live preview on the
    // character standing large in the stage above. Done saves, Cancel reverts.
    renderCustomizer(groups, current) {
      const panel = q(".terra-customizer");
      let tab = panel.dataset.tab && groups.some(g => g.id === panel.dataset.tab) ? panel.dataset.tab : groups[0].id;
      const draw = () => {
        panel.dataset.tab = tab;
        const g = groups.find(x => x.id === tab);
        panel.innerHTML = `
          <div class="terra-cust-tabs" role="tablist">${groups.map(x =>
            `<button type="button" role="tab" class="terra-cust-tab${x.id === tab ? " on" : ""}" data-tab="${x.id}">${x.label}</button>`).join("")}</div>
          <div class="terra-cust-row">${g.options.map(o =>
            `<button type="button" class="terra-cust-opt${current[g.id] === o.value ? " on" : ""}"
              data-group="${g.id}" data-value="${o.value}" aria-label="${g.label}: ${o.label}" aria-pressed="${current[g.id] === o.value}">
              ${o.color ? `<span class="terra-swatch" style="background:${o.color}"></span>` : ""}<span>${o.label}</span></button>`).join("")}</div>
          <div class="terra-cust-actions">
            <button type="button" class="terra-cust-cancel">Cancel</button>
            <button type="button" class="terra-cust-done">Done</button>
          </div>`;
        panel.querySelectorAll(".terra-cust-tab").forEach(b =>
          b.addEventListener("click", () => { tab = b.dataset.tab; draw(); }));
        panel.querySelectorAll(".terra-cust-opt").forEach(b =>
          b.addEventListener("click", () => {
            current = { ...current, [b.dataset.group]: b.dataset.value };
            custHandlers.onPick?.(b.dataset.group, b.dataset.value); draw();
          }));
        panel.querySelector(".terra-cust-done").addEventListener("click", () => custHandlers.onDone?.());
        panel.querySelector(".terra-cust-cancel").addEventListener("click", () => custHandlers.onCancel?.());
      };
      draw();
      q(".terra-cust-stage").hidden = false;
      panel.hidden = false;
    },
    showControls() { q(".terra-controls").hidden = false; },
    hideControls() { q(".terra-controls").hidden = true; },
    controlsOpen() { return !q(".terra-controls").hidden; },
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
    setRun(on) { const b = q(".terra-run"); b.classList.toggle("on", !!on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.textContent = on ? "Running — tap to walk" : "Run"; },
    setCrouch(on) { const b = q(".terra-crouch"); b.classList.toggle("on", !!on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.textContent = on ? "Crouching — tap to stand" : "Crouch"; },
    setInteract(show) { q(".terra-interact").hidden = !show; },
    renderHotbar(items, equipped, onPick) {
      const bar = q(".terra-hotbar"); bar.innerHTML = "";
      items.forEach((item, i) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "terra-slot" + (item.id === equipped ? " on" : "");
        b.dataset.id = item.id;
        b.title = item.name + " — tap again to put away";
        b.setAttribute("aria-label", item.name + " — tap to use, tap again to put away");
        b.setAttribute("aria-pressed", item.id === equipped ? "true" : "false");
        b.innerHTML = `<span class="terra-slot-icon">${item.icon || "•"}</span><span class="terra-slot-label">${item.name}</span><span class="terra-slot-key">${i + 1}</span>`;
        b.addEventListener("click", () => onPick(item.id));
        bar.appendChild(b);
      });
    },
    renderInventory(items, equipped, onPick) {
      const panel = q(".terra-inventory");
      panel.innerHTML = `<button class="terra-view-close" type="button" data-close="inventory" aria-label="Close gear list">✕ Close</button>
        <h2>Explorer gear</h2><p class='terra-panel-sub'>Unlimited carry, for now. Tap an item to use it; tap it again to put it away. Tap outside, swipe down, or tap ✕ Close to exit.</p>` +
        items.map(item => `<button type="button" class="terra-inv-item${item.id === equipped ? " on" : ""}" data-id="${item.id}">
          <span class="terra-slot-icon">${item.icon || "•"}</span>
          <span><b>${item.name}</b><small>${item.description || ""}</small></span></button>`).join("");
      panel.querySelector("[data-close]").addEventListener("click", () => requestClose("inventory"));
      panel.querySelectorAll(".terra-inv-item").forEach(b =>
        b.addEventListener("click", () => { onPick(b.dataset.id); closePanel(".terra-inventory"); }));
    },
    toggleInventory(force) {
      const p = q(".terra-inventory");
      p.hidden = force === undefined ? !p.hidden : !force;
      if (!p.hidden) closePanel(".terra-journal");
      syncBackdrop();
      return !p.hidden;
    },
    inventoryOpen() { return !q(".terra-inventory").hidden; },
    journalOpen() { return !q(".terra-journal").hidden; },
    closeJournal() { closePanel(".terra-journal"); },
    closeInventory() { closePanel(".terra-inventory"); },
    toggleJournal(notes, photos, onNotes, force) {
      const panel = q(".terra-journal");
      const open = force === undefined ? panel.hidden : force;
      if (!open) { closePanel(".terra-journal"); return false; }
      panel.innerHTML = `<button class="terra-view-close" type="button" data-close="journal" aria-label="Close journal">✕ Close</button>
        <h2>Field journal</h2>
        <p class='terra-panel-sub'>Tap ✕ Close, tap Journal again, swipe down, or tap outside to exit.</p>
        <textarea class="terra-notes" rows="6" placeholder="Write what you saw… (dictation later)"></textarea>
        <div class="terra-photos">${(photos || []).map(ph =>
          `<figure><img alt="Field photograph" src="${ph.img}"><figcaption>${ph.label}</figcaption></figure>`).join("") ||
          "<p class='terra-panel-sub'>No photographs yet. Tap Camera at the bottom, then tap ● Photo.</p>"}</div>
        <button type="button" class="terra-panel-close">Close journal</button>`;
      const ta = panel.querySelector(".terra-notes");
      ta.value = notes || "";
      ta.addEventListener("input", () => onNotes(ta.value));
      panel.querySelector("[data-close]").addEventListener("click", () => requestClose("journal"));
      panel.querySelector(".terra-panel-close").addEventListener("click", () => requestClose("journal"));
      closePanel(".terra-inventory");
      panel.hidden = false; syncBackdrop();
      return true;
    },
    setBinoculars(on) { q(".terra-binoc").hidden = !on; },
    setCameraView(on) { q(".terra-camera-view").hidden = !on; },
    setLamp(on) { const b = q(".terra-lamp"); b.classList.toggle("on", !!on);
      b.setAttribute("aria-pressed", on ? "true" : "false"); b.textContent = on ? "Lamp on — tap to turn off" : "Lamp"; },
  };
  root.addEventListener("click", e => { const b = e.target.closest("button"); if (b) b.blur(); }); // Space must jump, not re-press focused button
  q(".terra-inv-btn").addEventListener("click", () => hud.toggleInventory());
  q(".terra-help-btn").addEventListener("click", () => hud.showControls());
  // First run: show the controls card once. ? reopens it any time.
  try {
    if (!localStorage.getItem("terra-controls-seen")) {
      hud.showControls();
      localStorage.setItem("terra-controls-seen", "1");
    }
  } catch { /* private mode: help button still works */ }
  return hud;
}
