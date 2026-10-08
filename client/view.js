/* global PIXI */
import { PLATFORMS } from "../shared/sim.js";

// Rendering only: takes plain positions (in physics meters) and draws them.
// Knows nothing about networking or game rules.

const PX_PER_M = 64;
const WORLD_H_M = 16.875; // 1080px / 64
const WIDTH = 1920;
const HEIGHT = 1080;

export function toPixi(x, y) {
  return { x: x * PX_PER_M, y: (WORLD_H_M - y) * PX_PER_M };
}

export function createView() {
  // ?res=0.5 renders at half resolution (weak phones / testing); CSS still
  // scales the canvas to the window
  const res = Number(new URLSearchParams(location.search).get("res")) || 1;
  const app = new PIXI.Application({ width: WIDTH, height: HEIGHT, resolution: Math.min(1, Math.max(0.1, res)) });
  document.body.appendChild(app.view);

  const background = PIXI.Sprite.from("./assets/background.jpg");
  background.anchor.set(0.5);
  app.stage.addChild(background);

  for (const p of PLATFORMS) {
    const s = PIXI.Sprite.from("./assets/platform.png");
    s.anchor.set(0.5, 0.8);
    const pos = toPixi(p.x, p.y);
    s.position.set(pos.x, pos.y);
    app.stage.addChild(s);
  }

  const characters = {
    1: PIXI.Sprite.from("./assets/red_character.png"),
    2: PIXI.Sprite.from("./assets/blue_character.png"),
  };
  for (const s of Object.values(characters)) {
    s.anchor.set(0.5);
    s.visible = false;
    app.stage.addChild(s);
  }

  const bulletTexture = PIXI.Texture.from("./assets/bullet.png");
  const bulletPool = [];

  // Character sprites are 3x size so they stay sharp when zooming.
  const CHAR_SCALE = 1 / 3;

  return {
    app,
    // players: [{ id, x, y, dir }], bullets: [{ x, y, vx }]
    draw(players, bullets) {
      for (const [id, s] of Object.entries(characters)) {
        const p = players.find((pl) => pl.id === Number(id));
        s.visible = !!p;
        if (!p) continue;
        const pos = toPixi(p.x, p.y);
        s.position.set(pos.x, pos.y);
        s.scale.set(p.dir ? CHAR_SCALE : -CHAR_SCALE, CHAR_SCALE);
      }

      while (bulletPool.length < bullets.length) {
        const s = new PIXI.Sprite(bulletTexture);
        s.anchor.set(0.5);
        app.stage.addChild(s);
        bulletPool.push(s);
      }
      bulletPool.forEach((s, i) => {
        const b = bullets[i];
        s.visible = !!b;
        if (!b) return;
        const pos = toPixi(b.x, b.y);
        s.position.set(pos.x, pos.y);
        s.scale.x = b.vx < 0 ? -1 : 1;
      });

      // camera: center between visible players
      if (players.length > 0) {
        let cx = 0;
        let cy = 0;
        for (const p of players) {
          cx += p.x;
          cy += p.y;
        }
        const c = toPixi(cx / players.length, cy / players.length);
        background.position.set(c.x, c.y);
        app.stage.pivot.set(c.x, c.y);
        app.stage.position.set(WIDTH / 2, HEIGHT / 2);
      }
    },
  };
}
