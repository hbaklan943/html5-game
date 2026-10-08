import { createView } from "./view.js";
import { createHud } from "./hud.js";
import { createKeyboard } from "./input.js";
import { startLocal } from "./local.js";
import { startOnline } from "./online.js";

// ?local          -> two players on one keyboard (no server needed)
// ?room=CODE      -> online, join/create a private room
// (nothing)       -> online, quick match into any open public room
const params = new URLSearchParams(location.search);
const view = createView();
const hud = createHud();
const keyboard = createKeyboard();

if (typeof stats !== "undefined") {
  /* global stats */
  view.app.ticker.add(() => stats.update());
}

if (params.has("local")) {
  startLocal(view, hud, keyboard);
} else {
  startOnline(view, hud, keyboard, { room: params.get("room") || undefined });
}
