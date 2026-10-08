import { createView } from "./view.js";
import { createHud } from "./hud.js";
import { createKeyboard } from "./input.js";
import { startLocal } from "./local.js";
import { startOnline } from "./online.js";
import { createTouchControls, isTouchDevice } from "./touch.js";

// ?local          -> two players on one keyboard (no server needed)
// ?room=CODE      -> online, join/create a private room
// (nothing)       -> online, quick match into any open public room
const params = new URLSearchParams(location.search);
const view = createView();
const hud = createHud();
const keyboard = createKeyboard();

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
  startLocal(view, hud, keyboard);
} else {
  if (isTouchDevice()) createTouchControls(keyboard);
  startOnline(view, hud, keyboard, { room: params.get("room") || undefined });
}
