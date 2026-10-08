import { SPAWNS } from "../shared/sim.js";

// Turns game events (shared/sim.js step() events) into sounds and visual
// effects. Purely cosmetic: nothing here touches game state.
//
// meId: the local player's id online (so "you got hit" feels different from
// "you hit them"); null in local two-player mode.

const TEAM_COLORS = {
  1: [0xff4d4d, 0xff8a5c, 0xffd36b],
  2: [0x4d8dff, 0x7fd0ff, 0xffffff],
  3: [0x6fbf4f, 0xb6e388, 0xffffff],
  4: [0xf2c037, 0xffe08a, 0xffffff],
};
const SPARK = [0xffffff, 0xfff1a8, 0xffc14d, 0xff7a3d];
const DUST = [0xe8c9a0, 0xd9b48a, 0xf4e0c0];

export function createFeedback(view, sfx, getMeId = () => null) {
  const pan = (x) => view.screenPan(x);
  let pendingRespawns = []; // timers; cancelled when that death ended the match

  function handle(e) {
    const me = getMeId();
    switch (e.type) {
      case "shot": {
        const dir = Math.sign(e.vx) || 1;
        // muzzle flash + a few sparks forward, at the barrel tip (the gun
        // sits at the middle of the body; its barrel ends ~0.3 m in front)
        const mx = e.x + dir * 0.3;
        const my = e.y; // shot events carry the bullet's spawn point (barrel height)
        view.burst(mx, my, { count: 2, speed: 0.5, size: 0.35, shrink: 0.1, life: 0.06, gravity: 0, colors: [0xfff6c8] });
        view.burst(mx, my, { count: 5, angle: dir > 0 ? 0 : Math.PI, spread: 0.7, speed: 7, size: 0.08, life: 0.15, gravity: 0, colors: SPARK });
        view.recoil(e.owner, 1);
        sfx.shot(pan(e.x));
        break;
      }
      case "hit": {
        view.flash(e.target, 0.1);
        // bright pop at the impact point, then sparks flying with the bullet
        view.burst(e.x, e.y, { count: 1, speed: 0, size: 0.7, shrink: 0.3, life: 0.07, gravity: 0, colors: [0xffffff] });
        view.burst(e.x, e.y, { count: 22, angle: e.dir > 0 ? 0 : Math.PI, spread: 1.5, speed: 10, size: 0.16, life: 0.4, gravity: -10, colors: SPARK });
        view.squash(e.target, 0.8, 1.15);
        if (e.target === me) {
          view.shake(0.45);
          sfx.hurt(pan(e.x));
        } else if (e.owner === me) {
          view.shake(0.15);
          sfx.hitConfirm(pan(e.x));
        } else {
          view.shake(0.2);
          sfx.hit(pan(e.x));
        }
        break;
      }
      // Jump / land: kept subtle on purpose (a slight squash, a little dust).
      case "jump": {
        view.squash(e.id, 0.95, 1.05);
        const feet = e.y - 0.5;
        if (e.double) {
          view.burst(e.x, feet, { count: 4, angle: -Math.PI / 2, spread: 1.6, speed: 1.5, size: 0.07, life: 0.22, gravity: 0, drag: 6, colors: [0xe8e8e8] });
          sfx.doubleJump(pan(e.x));
        } else {
          view.burst(e.x, feet, { count: 3, angle: Math.PI / 2, spread: 2.4, speed: 1.2, size: 0.06, life: 0.2, gravity: -2, colors: DUST });
          sfx.jump(pan(e.x));
        }
        break;
      }
      case "land": {
        const s = Math.max(0.15, Math.min(1, e.speed / 16));
        view.squash(e.id, 1 + 0.08 * s, 1 - 0.07 * s);
        if (s > 0.4) {
          const feet = e.y - 0.5;
          const n = Math.round(1 + 3 * s);
          view.burst(e.x - 0.25, feet, { count: n, angle: Math.PI * 0.95, spread: 0.4, speed: 1 + 1.5 * s, size: 0.06, life: 0.22, gravity: -2, drag: 6, colors: DUST });
          view.burst(e.x + 0.25, feet, { count: n, angle: Math.PI * 0.05, spread: 0.4, speed: 1 + 1.5 * s, size: 0.06, life: 0.22, gravity: -2, drag: 6, colors: DUST });
        }
        sfx.land(pan(e.x), s);
        break;
      }
      case "death": {
        // the body is below / beside the screen: burst at the visible edge
        const y = Math.max(e.y, view.screenBottom() + 0.4);
        const colors = TEAM_COLORS[e.target] ?? SPARK;
        view.burst(e.x, y, { count: 36, angle: Math.PI / 2, spread: 1.2, speed: 14, size: 0.2, life: 0.8, gravity: -18, colors });
        view.burst(e.x, y, { count: 14, angle: Math.PI / 2, spread: 2.5, speed: 6, size: 0.3, life: 0.5, gravity: -4, colors: [0xffffff] });
        view.shake(e.target === me ? 0.7 : 0.4);
        sfx.death(pan(e.x));
        // respawn sparkle (the server already moved the player back)
        const spawn = SPAWNS[e.target];
        if (spawn) {
          const timer = setTimeout(() => {
            view.blink(e.target, 0.9);
            view.burst(spawn.x, spawn.y, { count: 18, spread: Math.PI * 2, speed: 3, size: 0.1, life: 0.6, gravity: 0, drag: 3, colors });
            sfx.respawn(pan(spawn.x));
          }, 120);
          pendingRespawns.push(timer);
        }
        break;
      }
      case "win":
        pendingRespawns.forEach(clearTimeout);
        pendingRespawns = [];
        if (me && e.winner !== me) sfx.lose();
        else sfx.win();
        break;
    }
  }

  return { handle };
}
