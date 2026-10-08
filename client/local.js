/* global planck */
import { createSim, DT_MS, PLAYER_IDS } from "../shared/sim.js";
import { KEYMAP_ARROWS, KEYMAP_WASD } from "./input.js";

// Same-keyboard two player mode, running the shared sim locally.
// Red (1): arrows + shift. Blue (2): WASD + space.
export function startLocal(view, hud, keyboard, feedback, ui) {
  const sim = createSim(planck);
  let prev = snapshot();
  let acc = 0;
  let lastFrame = performance.now();
  let endShown = false;

  ui.hideAll();
  ui.bindRoom({
    ready: () => {},
    leave: () => (location.href = location.pathname),
    quitText: "Maç biter, menüye dönülür.",
  });
  hud.setName(1, "Kırmızı");
  hud.setName(2, "Mavi");
  hud.setStatus("Kırmızı: oklar + shift · Mavi: WASD + boşluk");

  function snapshot() {
    return PLAYER_IDS.map((id) => sim.getPlayerState(id));
  }

  view.app.ticker.add(() => {
    const now = performance.now();
    acc = Math.min(acc + (now - lastFrame), 250);
    lastFrame = now;
    while (acc >= DT_MS) {
      prev = snapshot();
      const events = sim.step({ 1: keyboard.bits(KEYMAP_ARROWS), 2: keyboard.bits(KEYMAP_WASD) });
      events.forEach(feedback.handle);
      keyboard.endTick();
      acc -= DT_MS;
    }
    const alpha = acc / DT_MS;
    const cur = snapshot();
    const players = cur.map((c, i) => lerpPlayer(prev[i], c, alpha));
    view.draw(players, sim.bullets.map((b) => ({ x: b.x + b.vx * (alpha * DT_MS) / 1000, y: b.y, vx: b.vx })));
    for (const p of cur) hud.setHealth(p.id, p.health);
    if (sim.winner && !endShown) {
      endShown = true;
      ui.showLocalEnd(sim.winner, {
        rematch: () => {
          sim.reset();
          prev = snapshot();
          endShown = false;
          ui.hideAll();
        },
        leave: () => (location.href = location.pathname),
      });
    }
  });
}

export function lerpPlayer(a, b, t) {
  // don't smear across a respawn teleport
  if (Math.abs(a.x - b.x) > 3 || Math.abs(a.y - b.y) > 3) return b;
  return { id: b.id, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, dir: b.dir, vx: b.vx, onGround: b.onGround };
}
