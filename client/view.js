/* global PIXI */
import { PLATFORMS } from "../shared/sim.js";

// Rendering only: takes plain positions (in physics meters) and draws them.
// Knows nothing about networking or game rules.

const PX_PER_M = 64;
const WORLD_H_M = 16.875; // 1080px / 64
const WIDTH = 1920;
const HEIGHT = 1080;
const VIEW_W_M = WIDTH / PX_PER_M; // 30 m visible at zoom 1
const VIEW_H_M = HEIGHT / PX_PER_M; // 16.875 m

// Camera: frames all players with some margin, zooming in when they are close.
const CAMERA = {
  minZoom: 0.85, // furthest out (shows 35 x 20 m)
  maxZoom: 1.6, // closest in (shows ~19 x 10.5 m)
  padX: 5, // margin around the players, meters
  padY: 3.5,
  // Players are clamped into this area before framing, so someone flying
  // off the map does not drag the camera (and zoom) along with them.
  bounds: { minX: -2, maxX: 32, minY: 1, maxY: 20 },
  smoothTime: 0.18, // seconds; higher = lazier camera
};

// Where the camera wants to be for these players: center (meters) and zoom.
export function cameraTarget(players) {
  const b = CAMERA.bounds;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of players) {
    const x = Math.min(b.maxX, Math.max(b.minX, p.x));
    const y = Math.min(b.maxY, Math.max(b.minY, p.y));
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const fit = Math.min(
    VIEW_W_M / (maxX - minX + 2 * CAMERA.padX),
    VIEW_H_M / (maxY - minY + 2 * CAMERA.padY)
  );
  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    zoom: Math.min(CAMERA.maxZoom, Math.max(CAMERA.minZoom, fit)),
  };
}

// half of the visible area at a zoom level, meters
export function viewHalfSize(zoom) {
  return { w: VIEW_W_M / 2 / zoom, h: VIEW_H_M / 2 / zoom };
}

export function toPixi(x, y) {
  return { x: x * PX_PER_M, y: (WORLD_H_M - y) * PX_PER_M };
}

export function createView() {
  // ?res=0.5 renders at half resolution (weak phones / testing); CSS still
  // scales the canvas to the window
  const res = Number(new URLSearchParams(location.search).get("res")) || 1;
  const app = new PIXI.Application({ width: WIDTH, height: HEIGHT, resolution: Math.min(1, Math.max(0.1, res)) });
  document.body.appendChild(app.view);

  // The backdrop is fixed to the screen (it is exactly 1920x1080); only the
  // world container moves and zooms with the camera.
  const background = PIXI.Sprite.from("./assets/background.jpg");
  app.stage.addChild(background);
  const world = new PIXI.Container();
  app.stage.addChild(world);
  const camera = { x: 15, y: 9, zoom: 1, ready: false };
  let lastDraw = performance.now();

  for (const p of PLATFORMS) {
    const s = PIXI.Sprite.from("./assets/platform.png");
    s.anchor.set(0.5, 0.8);
    const pos = toPixi(p.x, p.y);
    s.position.set(pos.x, pos.y);
    world.addChild(s);
  }

  const characters = {
    1: PIXI.Sprite.from("./assets/red_character.png"),
    2: PIXI.Sprite.from("./assets/blue_character.png"),
  };
  for (const s of Object.values(characters)) {
    s.anchor.set(0.5);
    s.visible = false;
    world.addChild(s);
  }

  const bulletTexture = PIXI.Texture.from("./assets/bullet.png");
  const bulletPool = [];

  // Character sprites are 3x size so they stay sharp when zooming.
  const CHAR_SCALE = 1 / 3;

  function updateCamera(players) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastDraw) / 1000);
    lastDraw = now;
    if (players.length === 0) return;
    const target = cameraTarget(players);

    if (!camera.ready) {
      Object.assign(camera, target, { ready: true });
    } else {
      // frame-rate independent exponential smoothing; zoom is smoothed in
      // log space so zooming in and out feel equally fast
      const k = 1 - Math.exp(-dt / CAMERA.smoothTime);
      camera.x += (target.x - camera.x) * k;
      camera.y += (target.y - camera.y) * k;
      camera.zoom = Math.exp(Math.log(camera.zoom) + (Math.log(target.zoom) - Math.log(camera.zoom)) * k);
    }

    const c = toPixi(camera.x, camera.y);
    world.pivot.set(c.x, c.y);
    world.position.set(WIDTH / 2, HEIGHT / 2);
    world.scale.set(camera.zoom);
  }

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
        world.addChild(s);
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

      updateCamera(players);
    },
  };
}
