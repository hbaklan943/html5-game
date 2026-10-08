import { createView } from "./view.js";
import { createHud } from "./hud.js";
import { createKeyboard } from "./input.js";
import { startLocal } from "./local.js";
import { startOnline } from "./online.js";
import { createTouchControls, createFullscreenButton, isTouchDevice } from "./touch.js";
import { createSfx } from "./sfx.js";
import { createFeedback } from "./feedback.js";
import { createUi } from "./ui.js";

// Starts at the menu. URL parameters:
//   ?room=CODE   invite link: the join field is pre-filled
//   ?local       straight into two players on one keyboard
const params = new URLSearchParams(location.search);
const view = createView();
const hud = createHud();
const keyboard = createKeyboard();
const sfx = createSfx();
hud.bindMute(sfx);
let meId = null; // set by online mode once the server assigns our player
const feedback = createFeedback(view, sfx, () => meId);
// ?debug: trigger effects from the devtools console, e.g.
//   __fx.handle({ type: "hit", target: 1, owner: 2, x: 19, y: 11.5, dir: 1 })
if (params.has("debug")) {
  window.__fx = feedback;
  window.__view = view;
}

// FPS meter (dev tool): only in debug mode, toggled together with F3
if (typeof stats !== "undefined") {
  /* global stats */
  let showStats = params.has("debug");
  stats.dom.style.display = showStats ? "" : "none";
  window.addEventListener("keydown", (e) => {
    if (e.code !== "F3") return;
    showStats = !showStats;
    stats.dom.style.display = showStats ? "" : "none";
  });
  view.app.ticker.add(() => showStats && stats.update());
}

// iPhone Safari ignores user-scalable=no and touch-action on the page, so a
// double tap on empty space zooms in. Swallow the second tap of a double tap
// (not on buttons/inputs, so fast taps there still click) and pinch gestures.
let lastTouchEnd = 0;
document.addEventListener(
  "touchend",
  (e) => {
    const now = e.timeStamp;
    const interactive = e.target.closest?.("button, input, a, .tbtn");
    if (now - lastTouchEnd < 350 && !interactive) e.preventDefault();
    lastTouchEnd = now;
  },
  { passive: false },
);
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("dblclick", (e) => e.preventDefault());

const ui = createUi();
const touch = isTouchDevice();
if (touch) createFullscreenButton();

// behind the menu: the empty arena
const idle = () => view.draw([], []);
view.app.ticker.add(idle);

let touchReady = false;

function play({ mode, room, name }) {
  view.app.ticker.remove(idle);
  if (touch && !touchReady) {
    createTouchControls(keyboard);
    touchReady = true;
  }
  startOnline(view, hud, keyboard, feedback, {
    mode,
    room,
    name,
    ui,
    onMe: (id) => (meId = id),
    onLeave: () => backToMenu(),
    // e.g. unknown room code: back to the menu with the message
    onFail: (code) => backToMenu({ error: code, code: room }),
  });
}

// Leave a session without reloading the page: the session already stopped
// its loops and closed its connection.
function backToMenu({ error, code } = {}) {
  meId = null;
  hud.setYou(0);
  for (const id of [1, 2, 3, 4]) {
    hud.setName(id, "—");
    hud.setHealth(id, undefined);
  }
  hud.setStatus("");
  history.replaceState(null, "", location.pathname);
  view.app.ticker.add(idle);
  showMenu({ error, code });
}

function showMenu({ error, code } = {}) {
  ui.showMenu({ onPlay: play, onLocal: local, error, code, allowLocal: !touch });
}

function local() {
  view.app.ticker.remove(idle);
  startLocal(view, hud, keyboard, feedback, ui);
}

if (params.has("local")) {
  local();
} else {
  showMenu({ code: params.get("room") });
}
