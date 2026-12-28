// Dual-slot crash-proof autosave (descendant of The Ninth Bell design).
// Write inactive slot -> read back -> verify checksum -> flip pointer.
export function checksum(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export class SaveSystem {
  constructor({ key = "terra-save", storage = globalThis.localStorage, version = 1 } = {}) {
    this.key = key; this.storage = storage; this.version = version;
  }
  _readSlot(slot) {
    try {
      const raw = this.storage.getItem(`${this.key}:${slot}`);
      if (!raw) return null;
      const env = JSON.parse(raw);
      if (checksum(env.payload) !== env.checksum) return { corrupt: true };
      return { data: JSON.parse(env.payload), savedAt: env.savedAt };
    } catch { return { corrupt: true }; }
  }
  load() {
    const active = this.storage.getItem(`${this.key}:active`) === "b" ? "b" : "a";
    const first = this._readSlot(active);
    if (first && !first.corrupt) return first.data;
    const other = this._readSlot(active === "a" ? "b" : "a");
    if (other && !other.corrupt) return other.data; // corrupt-slot recovery
    return null;
  }
  save(data) {
    const active = this.storage.getItem(`${this.key}:active`) === "b" ? "b" : "a";
    const next = active === "a" ? "b" : "a";
    const payload = JSON.stringify({ ...data, _v: this.version });
    const env = JSON.stringify({ payload, checksum: checksum(payload), savedAt: Date.now() });
    try {
      this.storage.setItem(`${this.key}:${next}`, env);
      const back = this._readSlot(next);
      if (!back || back.corrupt) return false;
      this.storage.setItem(`${this.key}:active`, next);
      return true;
    } catch { return false; }
  }
  clear() { ["a", "b", "active"].forEach(s => this.storage.removeItem(`${this.key}:${s}`)); }
  exportCode(data) {
    const payload = JSON.stringify({ ...data, _v: this.version });
    return btoa(unescape(encodeURIComponent(payload))) + "." + checksum(payload);
  }
  importCode(code) {
    const [b64, sum] = String(code).split(".");
    const payload = decodeURIComponent(escape(atob(b64)));
    if (checksum(payload) !== sum) throw new Error("Save code checksum mismatch");
    return JSON.parse(payload);
  }
}
