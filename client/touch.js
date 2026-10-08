// On-screen buttons for phones and tablets. They do not have their own input
// path: each button presses a virtual key on the keyboard object, so touch
// goes through exactly the same code as the keyboard (tap latching,
// prediction, ...).
//
// Left thumb: move. Right thumb: jump (big), shoot (big), drop down (small).
// Every finger is tracked separately (run + jump + shoot at once), and a
// finger can slide from one button to its neighbour (left <-> right).

export function isTouchDevice() {
  if (new URLSearchParams(location.search).has("touch")) return true; // force, for testing
  return window.matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;
}

const LAYOUT = `
  <div class="touch-cluster touch-left">
    <div class="tbtn" data-code="ArrowLeft">◀</div>
    <div class="tbtn" data-code="ArrowRight">▶</div>
  </div>
  <div class="touch-cluster touch-right">
    <div class="tbtn shoot label" data-code="KeyJ">ATEŞ</div>
    <div class="tbtn" data-code="ArrowUp">▲</div>
    <div class="tbtn down" data-code="ArrowDown">▼</div>
  </div>
`;

export function createTouchControls(keyboard) {
  document.body.classList.add("is-touch");
  const root = document.createElement("div");
  root.className = "touch";
  root.innerHTML = LAYOUT;
  document.body.appendChild(root);

  const fingers = new Map(); // pointerId -> button element

  const buttonAt = (x, y) => document.elementFromPoint(x, y)?.closest?.(".tbtn") ?? null;

  const buttons = [...root.querySelectorAll(".tbtn")];

  function setFinger(pointerId, button) {
    const prev = fingers.get(pointerId) ?? null;
    if (prev === button) return;
    if (prev) keyboard.release(prev.dataset.code);
    if (button) {
      fingers.set(pointerId, button);
      keyboard.press(button.dataset.code);
      navigator.vibrate?.(8);
    } else {
      fingers.delete(pointerId);
    }
    const held = new Set(fingers.values());
    for (const b of buttons) b.classList.toggle("active", held.has(b));
  }

  for (const cluster of root.querySelectorAll(".touch-cluster")) {
    cluster.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      cluster.setPointerCapture(e.pointerId);
      setFinger(e.pointerId, buttonAt(e.clientX, e.clientY));
    });
    cluster.addEventListener("pointermove", (e) => {
      if (!fingers.has(e.pointerId)) return;
      // slide to a neighbouring button of the same cluster; outside: keep the
      // current one so a sloppy thumb does not drop the input
      const b = buttonAt(e.clientX, e.clientY);
      if (b && cluster.contains(b)) setFinger(e.pointerId, b);
    });
    const end = (e) => setFinger(e.pointerId, null);
    cluster.addEventListener("pointerup", end);
    cluster.addEventListener("pointercancel", end);
    cluster.addEventListener("lostpointercapture", end);
  }
  root.addEventListener("contextmenu", (e) => e.preventDefault());

  // Fullscreen hides the browser bars; on Android it can also lock landscape.
  // (iPhone Safari has no fullscreen API for pages, so no button there.)
  const el = document.documentElement;
  if (el.requestFullscreen) {
    const fs = document.createElement("button");
    fs.className = "touch-fullscreen";
    fs.textContent = "⛶ Tam ekran";
    fs.addEventListener("click", async () => {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else {
          await el.requestFullscreen({ navigationUI: "hide" });
          await screen.orientation?.lock?.("landscape");
        }
      } catch {
        // not allowed on this device; the game still works without it
      }
    });
    document.addEventListener("fullscreenchange", () => {
      fs.textContent = document.fullscreenElement ? "Tam ekrandan çık" : "⛶ Tam ekran";
    });
    root.appendChild(fs);
  }
}
