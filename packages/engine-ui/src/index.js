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
      <button class="terra-map-btn" type="button" aria-label="Open field map (M)">🗺 Map</button>
      <button class="terra-help-btn" type="button" aria-label="How to play — controls help">?</button>
      <button class="terra-mute-btn" type="button" aria-label="Enable sound" aria-pressed="false">🔇 Enable sound</button>
      <button class="terra-audio-banner" type="button">🔇 Sound is off — tap to enable sound</button>
      <button class="terra-fs-btn" type="button" aria-label="Full screen — hide browser bars">⛶ Full screen</button>
      <div class="terra-install" hidden role="dialog" aria-label="Play full screen">
        <button class="terra-view-close" type="button" data-close="install" aria-label="Close full-screen help">✕ Close</button>
        <h2>Play full screen</h2>
        <div class="terra-install-body"></div>
        <button type="button" class="terra-panel-close terra-install-ok">Got it</button>
      </div>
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
    <div class="terra-panel terra-camp" hidden role="dialog" aria-label="Camp and rest">
      <button class="terra-view-close" type="button" data-close="camp" aria-label="Close camp">✕ Close</button>
      <h2>⛺ Camp</h2>
      <p class='terra-panel-sub'>Tent pitched, fire laid. Resting passes the hours — herds move to their next ground, weather rolls on, and the nest season advances. Your camp stays here; pitch again anywhere dry.</p>
      <div class="terra-camp-btns">
        <button type="button" class="terra-panel-close terra-rest-dawn">🌅 Rest until dawn</button>
        <button type="button" class="terra-panel-close terra-rest-dusk">🌇 Rest until dusk</button>
        <button type="button" class="terra-panel-close terra-camp-cancel">Not yet — keep exploring</button>
      </div>
    </div>
    <div class="terra-panel terra-species-card" hidden role="dialog" aria-label="Species information">
      <button class="terra-view-close" type="button" data-close="species" aria-label="Close species card">✕ Close</button>
      <div class="terra-species-body"></div>
    </div>
    <div class="terra-binoc" hidden>
      <div class="terra-binoc-mask" aria-hidden="true"></div>
      <button class="terra-view-close" type="button" data-close="binoculars" aria-label="Exit binoculars">✕ Exit binoculars</button>
      <div class="terra-binoc-zoom" role="group" aria-label="Binocular zoom">
        <button type="button" class="terra-binoc-out" aria-label="Zoom out">−</button>
        <span class="terra-binoc-level">4×</span>
        <button type="button" class="terra-binoc-in" aria-label="Zoom in">+</button>
      </div>
      <div class="terra-view-hint">🔭 Drag anywhere to pan · Pinch or tap + / − to zoom · ✕ exits</div>
    </div>
    <div class="terra-camera-view" hidden>
      <div class="terra-cam-frame" aria-hidden="true"></div>
      <button class="terra-view-close" type="button" data-close="camera" aria-label="Exit camera">✕ Exit camera</button>
      <div class="terra-binoc-zoom terra-cam-zoom" role="group" aria-label="Camera zoom">
        <button type="button" class="terra-cam-out" aria-label="Zoom out">−</button>
        <span class="terra-cam-level">1×</span>
        <button type="button" class="terra-cam-in" aria-label="Zoom in">+</button>
      </div>
      <div class="terra-view-hint">📷 Drag anywhere to aim · Pinch or tap + / − to zoom · ● Photo shoots · ✕ exits</div>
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
        <li><b>Map</b> — tap Map (top right) or press M. The arrow is you; named places appear as you discover them. No animal dots — follow track sign, rumbles, and the binoculars.</li>
        <li><b>Finding Triceratops</b> — fresh three-toed tracks lead northeast from where you started. They graze in the morning, drink at noon, rest in shade at dusk. More groups and lone adults live across the valley.</li>
        <li><b>Sound</b> — footsteps, wind, birds, water, cave echo, dinosaur calls. If you see “Sound is off — tap to enable sound”, tap it (Safari and the installed app both require that tap; any tap also retries). The labelled Sound button at the right always shows on/off and never fades away. Dinosaur voices are inference — closed-mouth booms like living archosaurs, not movie roars.</li>
        <li><b>Full screen</b> — tap ⛶ Full screen (top left) to hide the browser's address bar and tabs. On iPhone, Safari can't do that from a web page — add Hell Creek to your Home Screen instead (Share → Add to Home Screen) and open it from the icon: no bars at all.</li>
        <li><b>Weather</b> — clouds build, rain falls: track sign washes out and the river rises, so crossings get deeper. After rain, fresh tracks show in the mud.</li>
        <li><b>Camp</b> — tap Camp kit (T) on dry land to pitch camp and rest until dawn or dusk instead of waiting out the clock.</li>
        <li><b>Field guide</b> — your Journal tracks every species: seen, sketched, photographed. Complete the guide.</li>
        <li><b>Nest season</b> — over each 7-day cycle the nesting levee goes eggs → hatchlings → growing young. Babies and juveniles grow as days pass.</li>
        <li><b>This help</b> — tap the ? button any time</li>
      </ul>
      <h2>Your gear</h2>
      <ul class="terra-controls-list">
        <li><b>Binoculars</b> — zoom in to scout what's ahead and spot danger from far away. The readout names places in view and how far they are. Drag to look; tap Binoculars again or ✕ Close to exit.</li>
        <li><b>Camera</b> — opens the viewfinder. Drag to aim, tap ● Photo to take a picture. Photos are saved into your Journal with the time and place. Tap Camera again or ✕ Close to exit.</li>
        <li><b>Journal</b> — your field notebook: write notes and see your photos and sketches. Entries stay saved on this device. Tap Journal again or ✕ Close to exit.</li>
        <li><b>Lamp</b> — warm light for caves and night. Tap Lamp again to turn it off. The button and the state chip show when it's on.</li>
        <li><b>Camp kit</b> — pitch camp and rest until dawn or dusk. Not in water, not in the cave, not beside a predator.</li>
        <li><b>Crouch</b> — move slowly and quietly, good for getting close. Tap Crouch again to stand; running or jumping also stands you up.</li>
      </ul>
</div>
      <div class="terra-controls-foot">
        <button type="button" class="terra-panel-close terra-customize-open">Customize your explorer</button>
        <button type="button" class="terra-panel-close terra-controls-ok">Got it — start exploring</button>
        <button type="button" class="terra-panel-close terra-tips-replay">Replay quick tips</button>
        <label class="terra-autohide-row"><input type="checkbox" class="terra-autohide"> Auto-hide HUD — buttons fade while you explore, tap anywhere to bring them back (the Sound button stays visible)</label>
      </div>
    </div>
    <div class="terra-map" hidden role="dialog" aria-label="Field map">
      <button class="terra-view-close" type="button" data-close="map" aria-label="Close map">✕ Close</button>
      <h2>Field map</h2>
      <div class="terra-map-cols">
        <div class="terra-map-wrap"><canvas class="terra-map-canvas" width="720" height="720"></canvas></div>
        <div class="terra-map-side">
          <p class="terra-map-hint"></p>
          <p class="terra-panel-sub">▲ is you, pointing where you face.</p>
          <p class="terra-panel-sub">Named places appear once you discover them. Pale ground is where you've walked.</p>
          <p class="terra-panel-sub">No animal dots — follow track sign, rumbles, and the binoculars.</p>
          <p class="terra-panel-sub">Tap Map again, tap ✕ Close, or press M / Esc to exit.</p>
        </div>
      </div>
    </div>
    <div class="terra-cust-stage" hidden><div class="terra-view-hint terra-cust-hint">Your explorer — drag to rotate. Changes preview live.</div></div>
    <div class="terra-customizer" hidden role="dialog" aria-label="Customize your explorer"></div>
    <div class="terra-tip" hidden role="dialog" aria-label="Quick tips"></div>
    <div class="terra-stick" hidden><div class="terra-stick-base"></div><div class="terra-stick-knob"></div></div>`);
  const q = s => root.querySelector(s);
  // Engine registers one handler for view exits / shutter; panels can also
  // close themselves so the HUD never traps the player even unwired.
  let closeHandler = null, shutterHandler = null, customizeHandler = null, custHandlers = {}, mapHandler = null, muteHandler = null, campHandler = null, binocZoomHandler = null, camZoomHandler = null;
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
    if (id === "install") q(".terra-install").hidden = true;
    if (id === "map") q(".terra-map").hidden = true;
    if (id === "camp") q(".terra-camp").hidden = true;
    if (id === "customizer") { q(".terra-customizer").hidden = true; q(".terra-cust-stage").hidden = true; root.classList.remove("terra-customizing"); }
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
  swipeClose(q(".terra-camp"), "camp");
  swipeClose(q(".terra-inventory"), "inventory");
  swipeClose(q(".terra-journal"), "journal");
  backdrop.addEventListener("click", () => { requestClose("journal"); requestClose("inventory"); });
  root.querySelectorAll("[data-close]").forEach(b =>
    b.addEventListener("click", () => requestClose(b.dataset.close)));
  q(".terra-shutter").addEventListener("click", () => shutterHandler?.());
  q(".terra-controls-ok").addEventListener("click", () => requestClose("controls"));
  q(".terra-tips-replay").addEventListener("click", () => { q(".terra-controls").hidden = true; hud.showTips(true); });
  { let rx = null;
    const stage = q(".terra-cust-stage");
    stage.addEventListener("pointerdown", e => { rx = e.clientX; stage.setPointerCapture(e.pointerId); });
    stage.addEventListener("pointermove", e => { if (rx != null) { custHandlers.onRotate?.(e.clientX - rx); rx = e.clientX; } });
    stage.addEventListener("pointerup", () => rx = null);
    stage.addEventListener("pointercancel", () => rx = null);
  }
  q(".terra-customize-open").addEventListener("click", () => { q(".terra-controls").hidden = true; customizeHandler?.(); });
  q(".terra-rest-dawn").addEventListener("click", () => { q(".terra-camp").hidden = true; syncBackdrop(); campHandler?.("dawn"); });
  q(".terra-rest-dusk").addEventListener("click", () => { q(".terra-camp").hidden = true; syncBackdrop(); campHandler?.("dusk"); });
  q(".terra-camp-cancel").addEventListener("click", () => requestClose("camp"));

  const hud = {
    el: q(".terra-hud"),
    setCloseHandler(fn) { closeHandler = fn; },
    setShutterHandler(fn) { shutterHandler = fn; },
    setCustomizeHandler(fn) { customizeHandler = fn; },
    setMapHandler(fn) { mapHandler = fn; },
    setMuteHandler(fn, state, muted) { muteHandler = fn; hud.setAudioState(state, muted); },
    // Visible sound state at all times (Safari + installed PWA): a labelled
    // button that never auto-fades, plus a persistent enable banner until
    // audio is actually running and unmuted.
    setAudioState(state = "unavailable", muted = false) {
      const running = state === "running", on = running && !muted;
      const btn = q(".terra-mute-btn"), banner = q(".terra-audio-banner");
      btn.textContent = on ? "🔊 Sound on" : muted && running ? "🔇 Sound off" : "🔇 Enable sound";
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.setAttribute("aria-label", on ? "Sound on — tap to mute" : "Sound off — tap to enable sound");
      btn.classList.toggle("on", on);
      banner.hidden = on;
      banner.textContent = muted && running
        ? "🔇 Sound is muted — tap to turn sound on"
        : "🔇 Sound is off — tap to enable sound";
      root.classList.toggle("terra-audio-pending", !on);
    },
    mapOpen() { return !q(".terra-map").hidden; },
    setMapOpen(on) { q(".terra-map").hidden = !on;
      q(".terra-map-btn").classList.toggle("on", !!on);
      q(".terra-map-btn").setAttribute("aria-pressed", on ? "true" : "false"); },
    // Field map render: cached biome base, visited fog, discovered
    // landmarks, spawn, dotted track sign, player arrow. No animal dots.
    renderMap(d) {
      const cv = q(".terra-map-canvas"), ctx = cv.getContext("2d");
      const W = cv.width, H = cv.height, half = d.size / 2;
      const px = x => (x + half) / d.size * W, py = z => (z + half) / d.size * H;
      if (!cv._base) {
        cv._base = document.createElement("canvas"); cv._base.width = W; cv._base.height = H;
        const b = cv._base.getContext("2d"), N = 96, cell = W / N;
        const colors = { river:"#2e6f8e", floodplain:"#7fa653", forest:"#33582e", woodland:"#557c3a",
          riparian:"#4d7d45", swamp:"#3d5c3a", badlands:"#b08d5f" };
        for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
          const x = -half + (i + .5) / N * d.size, z = -half + (j + .5) / N * d.size;
          b.fillStyle = colors[d.sample(x, z)] || "#7fa653";
          b.fillRect(i * cell, j * cell, cell + 1, cell + 1);
        }
        b.fillStyle = "rgba(243,236,217,.92)"; b.font = "900 30px system-ui";
        b.fillText("N ↑", W - 74, 40);
      }
      ctx.drawImage(cv._base, 0, 0);
      // Fog: ground not yet walked stays dim.
      const cellPx = d.cell / d.size * W;
      ctx.fillStyle = "rgba(10,18,12,.40)";
      for (let cx = 0; cx < d.size / d.cell; cx++) for (let cz = 0; cz < d.size / d.cell; cz++)
        if (!d.visited.has(cx + "," + cz)) ctx.fillRect(cx * cellPx, cz * cellPx, cellPx + 1, cellPx + 1);
      // Dotted track sign from spawn to graze ground.
      if (d.trackSign) {
        ctx.strokeStyle = "#ffe9bd"; ctx.lineWidth = 4; ctx.setLineDash([2, 11]); ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(px(d.trackSign[0][0]), py(d.trackSign[0][1]));
        ctx.lineTo(px(d.trackSign[1][0]), py(d.trackSign[1][1])); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = "#ffe9bd"; ctx.font = "800 19px system-ui";
        ctx.fillText("track sign", px(d.trackSign[1][0]) + 10, py(d.trackSign[1][1]) - 8);
      }
      if (d.spawn) {
        ctx.fillStyle = "#f3ecd9"; ctx.beginPath();
        ctx.arc(px(d.spawn.x), py(d.spawn.z), 7, 0, 7); ctx.fill();
        ctx.font = "800 19px system-ui"; ctx.fillText("you started here", px(d.spawn.x) + 12, py(d.spawn.z) + 6);
      }
      for (const lm of d.landmarks) {
        ctx.fillStyle = "#e8b34b"; ctx.beginPath(); ctx.arc(px(lm.x), py(lm.z), 6, 0, 7); ctx.fill();
        ctx.strokeStyle = "rgba(20,30,18,.85)"; ctx.lineWidth = 3;
        ctx.font = "800 20px system-ui";
        ctx.strokeText(lm.name, px(lm.x) + 11, py(lm.z) + 7);
        ctx.fillStyle = "#fff6dd"; ctx.fillText(lm.name, px(lm.x) + 11, py(lm.z) + 7);
      }
      // Player arrow pointing along movement heading (N=-z, E=+x).
      const ax = px(d.player.x), ay = py(d.player.z);
      const ang = Math.atan2(Math.cos(d.player.heading), Math.sin(d.player.heading));
      ctx.save(); ctx.translate(ax, ay); ctx.rotate(ang);
      ctx.fillStyle = "#ffdf6b"; ctx.strokeStyle = "#2a1e08"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(20, 0); ctx.lineTo(-13, -12); ctx.lineTo(-7, 0); ctx.lineTo(-13, 12);
      ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
      ctx.fillStyle = "#fff6dd"; ctx.font = "900 20px system-ui";
      ctx.fillText("YOU", ax + 16, ay - 14);
      q(".terra-map-hint").textContent = d.herdHint || "";
    },
    setState(text) { const el = q(".terra-state"); el.textContent = text || ""; el.hidden = !text; },
    customizerOpen() { return !q(".terra-customizer").hidden; },
    closeCustomizer() { q(".terra-customizer").hidden = true; q(".terra-cust-stage").hidden = true; root.classList.remove("terra-customizing"); },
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
          <div class="terra-cust-head"><h2>Customize your explorer</h2>
            <p>Pick a category, tap an option — your explorer updates live on the right. Drag them to rotate.</p></div>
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
      q(".terra-tip").hidden = true;
      root.classList.add("terra-customizing");
      q(".terra-cust-stage").hidden = false;
      panel.hidden = false;
    },
    showControls() { q(".terra-controls").hidden = false; },
    // First-run tooltips: brief, dismissible, anchored to real buttons.
    showTips(force = false) {
      try { if (!force && localStorage.getItem("terra-tips-seen")) return; } catch {}
      const steps = [
        { sel: ".terra-mute-btn", text: "Sound: footsteps, wind, birds, and dinosaur calls. If it says Enable sound, tap it — Safari and the installed app need that tap. This button always shows whether sound is on or off." },
        { sel: ".terra-hotbar", text: "Your gear: Binoculars to scout far ahead, Camera for photos, Lamp for caves and night, Journal for sketches. Tap one to use it." },
        { sel: ".terra-map-btn", text: "Lost? Tap Map. The arrow is you, the dotted line is Triceratops track sign. No animal dots — tracking is the game." },
        { sel: ".terra-help-btn", text: "Every view has a ✕ Close button — or tap the gear again, or press Esc — to get back to exploring. Tap ? any time to reopen help." },
      ];
      const tip = q(".terra-tip"); let i = 0;
      const done = () => { tip.hidden = true;
        try { localStorage.setItem("terra-tips-seen", "1"); } catch {} };
      const draw = () => {
        const st = steps[i], target = q(st.sel);
        tip.innerHTML = `<div class="terra-tip-count">TIP ${i + 1} OF ${steps.length}</div>
          <p>${st.text}</p><div class="terra-tip-btns">
          <button type="button" class="terra-tip-skip">Skip tips</button>
          <button type="button" class="terra-tip-next">${i === steps.length - 1 ? "Start exploring" : "Next"}</button></div>`;
        tip.hidden = false;
        const r = target?.getBoundingClientRect();
        if (r) {
          const below = r.top < innerHeight / 2;
          tip.style.left = Math.max(10, Math.min(innerWidth - tip.offsetWidth - 10, r.left + r.width / 2 - tip.offsetWidth / 2)) + "px";
          tip.style.top = (below ? r.bottom + 12 : Math.max(10, r.top - 190)) + "px";
        }
        tip.querySelector(".terra-tip-next").addEventListener("click", () => { i++; i >= steps.length ? done() : draw(); });
        tip.querySelector(".terra-tip-skip").addEventListener("click", done);
      };
      draw();
    },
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
        `<div class="terra-inv-grid">` + items.map(item => `<button type="button" class="terra-inv-item${item.id === equipped ? " on" : ""}" data-id="${item.id}">
          <span class="terra-slot-icon">${item.icon || "•"}</span>
          <span><b>${item.name}</b><small>${item.description || ""}</small></span></button>`).join("") + `</div>`;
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
    toggleJournal(notes, photos, onNotes, force, hint, guide) {
      const panel = q(".terra-journal");
      const open = force === undefined ? panel.hidden : force;
      if (!open) { closePanel(".terra-journal"); return false; }
      panel.innerHTML = `<button class="terra-view-close" type="button" data-close="journal" aria-label="Close journal">✕ Close</button>
        <h2>Field journal</h2>
        <p class='terra-panel-sub'>Tap ✕ Close, tap Journal again, swipe down, or tap outside to exit.</p>
        ${hint ? `<p class='terra-journal-hint'>${hint}</p>` : ""}
        ${guide ? `<div class="terra-guide"><h3>Field guide — ${guide.filter(g => g.seen).length} of ${guide.length} species seen · ${guide.filter(g => g.sketched).length} sketched · ${guide.filter(g => g.photographed).length} photographed</h3>
          <div class="terra-guide-grid">${guide.map(g => `<div class="terra-guide-item${g.seen ? " seen" : ""}">
            <b>${g.seen ? g.name : "Unknown species"}</b>
            <small>${g.seen ? `${g.sketched ? "✎ sketched" : "○ not sketched"} · ${g.photographed ? "▣ photographed" : "○ no photo"}` : "Not seen yet — follow tracks, calls, and the binoculars"}</small>
          </div>`).join("")}</div></div>` : ""}
        <div class="terra-journal-cols">
          <div class="terra-journal-write"><h3>Your notes</h3>
            <textarea class="terra-notes" rows="8" placeholder="Write what you saw… (dictation later)"></textarea></div>
          <div class="terra-journal-photos"><h3>Photographs &amp; sketches</h3>
            <div class="terra-photos">${(photos || []).map(ph =>
              `<figure><img alt="Field photograph" src="${ph.img}"><figcaption>${ph.label}</figcaption></figure>`).join("") ||
              "<p class='terra-panel-sub'>No photographs yet. Tap Camera at the bottom, then tap ● Photo.</p>"}</div></div>
        </div>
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
    showCamp(onRest) {
      campHandler = onRest; q(".terra-camp").hidden = false; syncBackdrop();
    },
    campOpen() { return !q(".terra-camp").hidden; },
    closeCamp() { q(".terra-camp").hidden = true; syncBackdrop(); },
    showSpeciesCard(d) {
      const el = q(".terra-species-card");
      const L = d.labels || ["Size", "Diet", "Group", "Temperament"];
      q(".terra-species-body").innerHTML =
        `<h2>${d.name}</h2><p class="terra-panel-sub">${d.now}</p>
         ${d.story ? `<p class="terra-card-story">${d.story}</p>` : ""}
         <div class="terra-species-grid">
           <div><b>${L[0]}</b><span>${d.size}</span></div>
           <div><b>${L[1]}</b><span>${d.diet}</span></div>
           <div><b>${L[2]}</b><span>${d.group}</span></div>
           <div><b>${L[3]}</b><span>${d.temperament}</span></div>
         </div>
         <p><b>What the fossils say:</b> ${d.evidence}</p>
         <p><b>Our inference:</b> ${d.inference}</p>
         <p class="terra-panel-sub">Tap ✕ Close to keep exploring. Tap any dinosaur, fish, bird, tree or flower to learn more.</p>`;
      el.hidden = false;
    },
    closeSpeciesCard() { q(".terra-species-card").hidden = true; },
    speciesCardOpen() { return !q(".terra-species-card").hidden; },
    setBinoculars(on, label) { q(".terra-binoc").hidden = !on;
      if (label) q(".terra-binoc-level").textContent = label; },
    setBinocZoom(label) { q(".terra-binoc-level").textContent = label; },
    onBinocZoom(fn) { binocZoomHandler = fn; },
    setCameraView(on, label) { q(".terra-camera-view").hidden = !on;
      if (label) q(".terra-cam-level").textContent = label; },
    setCamZoom(label) { q(".terra-cam-level").textContent = label; },
    onCamZoom(fn) { camZoomHandler = fn; },
    setLamp(on) { const b = q(".terra-lamp"); b.classList.toggle("on", !!on);
      b.setAttribute("aria-pressed", on ? "true" : "false"); b.textContent = on ? "Lamp on — tap to turn off" : "Lamp"; },
  };
  root.addEventListener("click", e => { const b = e.target.closest("button"); if (b) b.blur(); }); // Space must jump, not re-press focused button
  q(".terra-inv-btn").addEventListener("click", () => hud.toggleInventory());
  q(".terra-help-btn").addEventListener("click", () => hud.showControls());
  q(".terra-cam-in").addEventListener("click", () => camZoomHandler && camZoomHandler(1));
  q(".terra-cam-out").addEventListener("click", () => camZoomHandler && camZoomHandler(-1));
  q(".terra-binoc-in").addEventListener("click", () => binocZoomHandler && binocZoomHandler(1));
  q(".terra-binoc-out").addEventListener("click", () => binocZoomHandler && binocZoomHandler(-1));
  q(".terra-map-btn").addEventListener("click", () => mapHandler ? mapHandler() : hud.setMapOpen(!hud.mapOpen()));
  const onSoundTap = async () => {
    const r = muteHandler ? await muteHandler() : null;
    if (r && typeof r === "object") hud.setAudioState(r.state, r.muted);
  };
  q(".terra-mute-btn").addEventListener("click", onSoundTap);
  q(".terra-audio-banner").addEventListener("click", onSoundTap);

  // --- Full screen (Dec 28 playtest: browser chrome eats landscape height) ---
  // Desktop/Android: Fullscreen API + landscape lock. iPhone Safari has no
  // element fullscreen, so there the button explains Add to Home Screen,
  // which launches standalone with no URL bar or tabs. Already-installed
  // (standalone) launches hide the button — nothing left to hide.
  const fsBtn = q(".terra-fs-btn"), installBox = q(".terra-install");
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const fsSupported = !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
  let installPrompt = null;
  addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; });
  const showInstallHelp = () => {
    q(".terra-install-body").innerHTML = isIOS
      ? `<p>iPhone Safari won't let a web page hide its address bar and tabs — but the installed app has none.</p>
         <ol><li>Tap Safari's <b>Share</b> button (square with an arrow).</li>
         <li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
         <li>Open <b>Hell Creek</b> from its Home Screen icon.</li></ol>
         <p>It plays full-screen in landscape, works offline, and your journal and progress stay on this device.</p>`
      : `<p>Full screen didn't start here. Installing Hell Creek removes the browser bars entirely:</p>
         <ol><li>Open the browser menu (⋮).</li><li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li>
         <li>Open <b>Hell Creek</b> from its icon.</li></ol>
         <p>It plays full-screen in landscape and works offline.</p>` +
        (installPrompt ? `<button type="button" class="terra-panel-close terra-install-now">Install Hell Creek</button>` : "");
    installBox.hidden = false;
    q(".terra-install-now")?.addEventListener("click", async () => {
      installPrompt?.prompt(); await installPrompt?.userChoice.catch(() => {});
      installPrompt = null; installBox.hidden = true;
    });
  };
  const syncFsBtn = () => {
    const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
    fsBtn.textContent = on ? "⛶ Exit full screen" : "⛶ Full screen";
    fsBtn.setAttribute("aria-pressed", on ? "true" : "false");
  };
  if (standalone) fsBtn.hidden = true;
  else fsBtn.addEventListener("click", async () => {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      try { await (document.exitFullscreen?.() || document.webkitExitFullscreen?.()); } catch {}
      return;
    }
    if (!fsSupported) { showInstallHelp(); return; }
    try {
      const el = document.documentElement;
      await (el.requestFullscreen ? el.requestFullscreen({ navigationUI: "hide" }).catch(() => el.requestFullscreen())
                                  : el.webkitRequestFullscreen());
      try { await screen.orientation?.lock?.("landscape"); } catch {}
    } catch { showInstallHelp(); }
  });
  document.addEventListener("fullscreenchange", syncFsBtn);
  document.addEventListener("webkitfullscreenchange", syncFsBtn);
  q(".terra-install-ok").addEventListener("click", () => installBox.hidden = true);
  hud.showInstallHelp = showInstallHelp;
  hud.isStandalone = standalone;

  // --- Auto-hide HUD: chrome fades after a few idle seconds, any touch wakes
  // it. Panels, map, tips and prompts never fade. Toggle lives in help (?). ---
  const autohideBox = q(".terra-autohide");
  let autohide = true, idleTimer = null;
  try { autohide = localStorage.getItem("terra-hud-autohide") !== "0"; } catch {}
  autohideBox.checked = autohide;
  const wakeHud = () => {
    root.classList.remove("terra-hud-idle");
    clearTimeout(idleTimer);
    if (!autohide) return;
    idleTimer = setTimeout(() => {
      const busy = [".terra-controls", ".terra-map", ".terra-inventory", ".terra-journal",
        ".terra-customizer", ".terra-tip", ".terra-install", ".terra-audio-banner"]
        .some(sel => !q(sel).hidden);
      if (!busy) root.classList.add("terra-hud-idle");
      else wakeHud();
    }, 7000);
  };
  autohideBox.addEventListener("change", () => {
    autohide = autohideBox.checked;
    try { localStorage.setItem("terra-hud-autohide", autohide ? "1" : "0"); } catch {}
    wakeHud();
  });
  addEventListener("pointerdown", wakeHud, { passive: true });
  addEventListener("keydown", wakeHud);
  wakeHud();
  // First run: show the controls card once. ? reopens it any time.
  try {
    if (!localStorage.getItem("terra-controls-seen")) {
      hud.showControls();
      localStorage.setItem("terra-controls-seen", "1");
    }
  } catch { /* private mode: help button still works */ }
  return hud;
}
