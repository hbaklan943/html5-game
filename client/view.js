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
  let time = 0;
  let trauma = 0; // screen shake, 0..1

  for (const p of PLATFORMS) {
    const s = PIXI.Sprite.from("./assets/platform.png");
    s.anchor.set(0.5, 0.8);
    const pos = toPixi(p.x, p.y);
    s.position.set(pos.x, pos.y);
    world.addChild(s);
  }

  // Character sprites are 3x size so they stay sharp when zooming. Anchored
  // at the feet so squash & stretch keeps them standing on the ground.
  const CHAR_SCALE = 1 / 3;
  const FEET = 0.5; // body half height, meters
  const characters = {};
  for (const [id, file] of [[1, "red_character.png"], [2, "blue_character.png"]]) {
    const sprite = PIXI.Sprite.from(`./assets/${file}`);
    sprite.anchor.set(0.5, 1);
    sprite.visible = false;
    const flash = new PIXI.ColorMatrixFilter();
    // add white to every colour channel (offsets are in 0..1): a white flash
    flash.matrix = [1, 0, 0, 0, 0.85, 0, 1, 0, 0, 0.85, 0, 0, 1, 0, 0.85, 0, 0, 0, 1, 0];
    world.addChild(sprite);
    characters[id] = {
      sprite,
      flash,
      sx: 1, // squash & stretch, eased back to 1
      sy: 1,
      flashLeft: 0, // seconds
      blinkLeft: 0,
      recoil: 0, // meters, eased back to 0
      tilt: 0,
    };
  }

  const bulletTexture = PIXI.Texture.from("./assets/bullet.png");
  const bulletPool = [];

  // Particles: small squares (fits the pixel-art look), drawn above everything.
  const fxLayer = new PIXI.Container();
  world.addChild(fxLayer);
  const particles = [];
  const MAX_PARTICLES = 400;

  function updateCamera(players, dt) {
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

    // shake: offset grows with trauma^2 (small hits stay subtle)
    trauma = Math.max(0, trauma - dt * 1.6);
    const amount = 30 * trauma * trauma;
    const ox = amount * Math.sin(time * 61.3) * Math.cos(time * 17.1);
    const oy = amount * Math.sin(time * 53.7 + 1.3) * Math.cos(time * 23.9);

    const c = toPixi(camera.x, camera.y);
    world.pivot.set(c.x, c.y);
    world.position.set(WIDTH / 2 + ox, HEIGHT / 2 + oy);
    world.scale.set(camera.zoom);
  }

  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        fxLayer.removeChild(p.sprite);
        particles.splice(i, 1);
        continue;
      }
      const drag = Math.exp(-p.drag * dt);
      p.vx *= drag;
      p.vy = p.vy * drag + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const t = p.age / p.life;
      const size = (p.size0 + (p.size1 - p.size0) * t) * PX_PER_M;
      const pos = toPixi(p.x, p.y);
      p.sprite.position.set(pos.x, pos.y);
      p.sprite.width = size;
      p.sprite.height = size;
      p.sprite.alpha = 1 - t * t;
    }
  }

  const ease = (dt, tau) => 1 - Math.exp(-dt / tau);

  return {
    app,

    // players: [{ id, x, y, dir, vx?, onGround? }], bullets: [{ x, y, vx }]
    draw(players, bullets) {
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastDraw) / 1000);
      lastDraw = now;
      time += dt;

      for (const [id, c] of Object.entries(characters)) {
        const p = players.find((pl) => pl.id === Number(id));
        c.sprite.visible = !!p;
        if (!p) continue;

        c.sx += (1 - c.sx) * ease(dt, 0.09);
        c.sy += (1 - c.sy) * ease(dt, 0.09);
        c.recoil += (0 - c.recoil) * ease(dt, 0.06);
        c.flashLeft = Math.max(0, c.flashLeft - dt);
        c.blinkLeft = Math.max(0, c.blinkLeft - dt);

        // a little waddle while running on the ground
        const speed = Math.abs(p.vx ?? 0);
        const running = p.onGround && speed > 0.5;
        const targetTilt = running ? Math.sin(time * 18) * 0.07 * Math.min(1, speed / 6) : 0;
        c.tilt += (targetTilt - c.tilt) * ease(dt, 0.05);
        const bob = running ? Math.abs(Math.sin(time * 18)) * 0.05 : 0;

        const dirSign = p.dir ? 1 : -1;
        const pos = toPixi(p.x - dirSign * c.recoil, p.y - FEET + bob);
        c.sprite.position.set(pos.x, pos.y);
        c.sprite.scale.set(dirSign * CHAR_SCALE * c.sx, CHAR_SCALE * c.sy);
        c.sprite.rotation = c.tilt;
        const flashing = c.flashLeft > 0;
        if (flashing !== c.flashing) {
          c.sprite.filters = flashing ? [c.flash] : null;
          c.flashing = flashing;
        }
        c.sprite.alpha = c.blinkLeft > 0 && Math.floor(c.blinkLeft * 12) % 2 === 0 ? 0.35 : 1;
      }

      while (bulletPool.length < bullets.length) {
        const s = new PIXI.Sprite(bulletTexture);
        s.anchor.set(0.5);
        world.addChildAt(s, world.getChildIndex(fxLayer));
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

      updateParticles(dt);
      updateCamera(players, dt);
    },

    // ---- effects (visual only; called by client/feedback.js) ----

    // Spray of particles. angle/spread in radians (0 = right, PI/2 = up).
    burst(x, y, o = {}) {
      const count = o.count ?? 10;
      for (let i = 0; i < count && particles.length < MAX_PARTICLES; i++) {
        const angle = (o.angle ?? Math.PI / 2) + (Math.random() - 0.5) * (o.spread ?? Math.PI * 2);
        const speed = (o.speed ?? 4) * (0.5 + Math.random() * 0.75);
        const sprite = new PIXI.Sprite(PIXI.Texture.WHITE);
        sprite.anchor.set(0.5);
        const colors = o.colors ?? [0xffffff];
        sprite.tint = colors[Math.floor(Math.random() * colors.length)];
        fxLayer.addChild(sprite);
        const size = (o.size ?? 0.12) * (0.7 + Math.random() * 0.6);
        particles.push({
          sprite,
          x: x + (Math.random() - 0.5) * (o.jitter ?? 0),
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          gravity: o.gravity ?? -12,
          drag: o.drag ?? 2,
          life: (o.life ?? 0.4) * (0.7 + Math.random() * 0.6),
          age: 0,
          size0: size,
          size1: size * (o.shrink ?? 0.2),
        });
      }
    },
    // 0..1; adds up, decays by itself
    shake(amount) {
      trauma = Math.min(1, trauma + amount);
    },
    flash(id, seconds = 0.1) {
      if (characters[id]) characters[id].flashLeft = seconds;
    },
    blink(id, seconds = 0.9) {
      if (characters[id]) characters[id].blinkLeft = seconds;
    },
    squash(id, sx, sy) {
      if (!characters[id]) return;
      characters[id].sx = sx;
      characters[id].sy = sy;
    },
    recoil(id, meters = 0.15) {
      if (characters[id]) characters[id].recoil = meters;
    },
    // -1 (left edge of the screen) .. 1 (right edge), for stereo sound
    screenPan(x) {
      const half = viewHalfSize(camera.zoom).w;
      return Math.max(-1, Math.min(1, (x - camera.x) / half));
    },
    // lowest visible height in meters (death effects at the bottom edge)
    screenBottom() {
      return camera.y - viewHalfSize(camera.zoom).h;
    },
  };
}
