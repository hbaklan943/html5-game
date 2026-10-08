import { IN_LEFT, IN_RIGHT, IN_UP, IN_DOWN, IN_SHOOT } from "../shared/sim.js";

// Key layouts. Uses KeyboardEvent.code (physical key), so it works the same
// on Turkish / QWERTY / AZERTY layouts.
export const KEYMAP_ARROWS = {
  ArrowLeft: IN_LEFT,
  ArrowRight: IN_RIGHT,
  ArrowUp: IN_UP,
  ArrowDown: IN_DOWN,
  ShiftRight: IN_SHOOT,
  ShiftLeft: IN_SHOOT,
};

export const KEYMAP_WASD = {
  KeyA: IN_LEFT,
  KeyD: IN_RIGHT,
  KeyW: IN_UP,
  KeyS: IN_DOWN,
  Space: IN_SHOOT,
};

// Online: one player, either layout works.
export const KEYMAP_ANY = { ...KEYMAP_ARROWS, ...KEYMAP_WASD, KeyJ: IN_SHOOT };

export function createKeyboard() {
  const held = new Set();
  // Keys pressed since the last tick. A tap that goes down and up between two
  // ticks (short press, low FPS) still counts as held for one tick.
  const tapped = new Set();
  const known = new Set(Object.keys(KEYMAP_ANY));
  // keys held by on-screen buttons (client/touch.js); counted, since two
  // fingers can hold the same button
  const virtual = new Map();

  const typing = (e) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;

  window.addEventListener("keydown", (e) => {
    if (typing(e)) return; // menu text fields: letters are letters, not controls
    if (known.has(e.code)) e.preventDefault(); // no page scroll on arrows/space
    if (e.repeat) return;
    held.add(e.code);
    tapped.add(e.code);
  });
  window.addEventListener("keyup", (e) => held.delete(e.code));
  // keys released while the window is unfocused would otherwise stay "held"
  const clear = () => {
    held.clear();
    tapped.clear();
    virtual.clear();
  };
  window.addEventListener("blur", clear);
  document.addEventListener("visibilitychange", () => document.hidden && clear());

  return {
    bits(keymap) {
      let bits = 0;
      for (const code of held) bits |= keymap[code] ?? 0;
      for (const code of tapped) bits |= keymap[code] ?? 0;
      for (const code of virtual.keys()) bits |= keymap[code] ?? 0;
      return bits;
    },
    // on-screen buttons
    press(code) {
      virtual.set(code, (virtual.get(code) ?? 0) + 1);
      tapped.add(code);
    },
    release(code) {
      const n = (virtual.get(code) ?? 0) - 1;
      if (n > 0) virtual.set(code, n);
      else virtual.delete(code);
    },
    // call once per sim tick, after reading bits()
    endTick() {
      tapped.clear();
    },
  };
}
