import { createView } from "./view.js";
import { createHud } from "./hud.js";
import { createKeyboard } from "./input.js";
import { startLocal } from "./local.js";
import { startOnline } from "./online.js";
import { createTouchControls, isTouchDevice } from "./touch.js";
import { createSfx } from "./sfx.js";
import { createFeedback } from "./feedback.js";

// ?local          -> two players on one keyboard (no server needed)
// ?room=CODE      -> online, join/create a private room
// (nothing)       -> online, quick match into any open public room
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

if (params.has("local")) {
  startLocal(view, hud, keyboard, feedback);
} else {
  if (isTouchDevice()) createTouchControls(keyboard);
  startOnline(view, hud, keyboard, feedback, {
    room: params.get("room") || undefined,
    onMe: (id) => (meId = id),
  });
}
