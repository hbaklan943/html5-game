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

  // Characters are a small rig: two feet, the body, the gun on top. The art
  // is drawn at 3x so it stays sharp when zooming; everything below is in
  // those source pixels (192 px = 1 m), relative to the point between the
  // feet. The rig is flipped and squashed as a whole.
  const CHAR = {
    scale: 1 / 3,
    bodyLift: 14, // the body floats this much above the ground so the feet show
    footRestX: [-36, 40], // standing pose, back foot / front foot
    // Walking (Gun Mayhem style): each foot runs around its own ellipse,
    // centred on its standing position, the two half a turn apart. On the
    // lower half the foot is on the ground and moves backwards, on the upper
    // half it lifts and swings forward.
    stepRadiusX: 16,
    stepRadiusY: 12,
    strideM: 1.3, // meters travelled per full foot cycle
    airFeet: [[-34, -12], [40, -26]], // pose while airborne
    gunX: 0, // top edge of the gun (the barrel) at the middle of the body
    gunY: -(14 + 96),
    gunKickX: 26, // recoil: gun slides back and tips up
    gunKickRot: 0.35,
  };
  const FEET = 0.5; // body half height, meters (physics box)
  const flashMatrix = [1, 0, 0, 0, 0.85, 0, 1, 0, 0, 0.85, 0, 0, 1, 0, 0.85, 0, 0, 0, 1, 0];
  const characters = {};
  // green and yellow reuse the blue/red art with a hue shift until they get
  // their own drawings (greys and white are not affected by a hue rotation)
  const BODIES = [
    [1, "red_body.png", 0],
    [2, "blue_body.png", 0],
    [3, "blue_body.png", -95],
    [4, "red_body.png", 48],
  ];
  for (const [id, file, hue] of BODIES) {
    const rig = new PIXI.Container();
    rig.visible = false;
    const body = PIXI.Sprite.from(`./assets/${file}`);
    body.anchor.set(0.5, 1);
    body.position.set(0, -CHAR.bodyLift);
    if (hue) {
      const tint = new PIXI.ColorMatrixFilter();
      tint.hue(hue, false);
      body.filters = [tint];
    }
    rig.addChild(body);
    const gun = PIXI.Sprite.from("./assets/gun.png");
    gun.anchor.set(63.5 / 128, 0); // horizontal centre, top edge of the barrel
    rig.addChild(gun);
    // feet in front of the body
    const feet = [0, 1].map((i) => {
      const f = PIXI.Sprite.from("./assets/foot.png");
      f.anchor.set(0.5, 1);
      f.position.set(CHAR.footRestX[i], 0);
      rig.addChild(f);
      return f;
    });
    const flash = new PIXI.ColorMatrixFilter();
    // add white to every colour channel (offsets are in 0..1): a white flash
    flash.matrix = flashMatrix;
    world.addChild(rig);
    characters[id] = {
      rig,
      feet,
      gun,
      flash,
      sx: 1, // squash & stretch, eased back to 1
      sy: 1,
      flashLeft: 0, // seconds
      blinkLeft: 0,
      recoil: 0, // 0..1, eased back to 0
      phase: 0, // walk cycle, radians
      walk: 0, // 0 standing .. 1 walking, eased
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
    // nobody in the arena (menu): frame the whole map
    const target = players.length ? cameraTarget(players) : { x: 15, y: 9.4, zoom: 1 };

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
        c.rig.visible = !!p;
        if (!p) continue;

        c.sx += (1 - c.sx) * ease(dt, 0.09);
        c.sy += (1 - c.sy) * ease(dt, 0.09);
        c.recoil += (0 - c.recoil) * ease(dt, 0.07);
        c.flashLeft = Math.max(0, c.flashLeft - dt);
        c.blinkLeft = Math.max(0, c.blinkLeft - dt);

        const dirSign = p.dir ? 1 : -1;
        // forward speed in the facing direction (negative when backing up,
        // e.g. while knocked back) drives the walk cycle
        const forward = (p.vx ?? 0) * dirSign;
        const speed = Math.abs(forward);
        if (p.onGround) c.phase += (forward * dt / CHAR.strideM) * Math.PI * 2;
        const walking = p.onGround ? Math.min(1, speed / 1.2) : 0;
        c.walk += (walking - c.walk) * ease(dt, 0.06);

        c.feet.forEach((foot, i) => {
          let tx;
          let ty;
          if (p.onGround) {
            const theta = c.phase + i * Math.PI;
            const walkX = CHAR.footRestX[i] - CHAR.stepRadiusX * Math.cos(theta);
            const walkY = -CHAR.stepRadiusY * Math.max(0, Math.sin(theta));
            tx = CHAR.footRestX[i] + (walkX - CHAR.footRestX[i]) * c.walk;
            ty = walkY * c.walk;
          } else {
            [tx, ty] = CHAR.airFeet[i];
          }
          const k = ease(dt, 0.03);
          foot.x += (tx - foot.x) * k;
          foot.y += (ty - foot.y) * k;
        });

        c.gun.position.set(CHAR.gunX - CHAR.gunKickX * c.recoil, CHAR.gunY);
        c.gun.rotation = -CHAR.gunKickRot * c.recoil;

        const pos = toPixi(p.x, p.y - FEET);
        c.rig.position.set(pos.x, pos.y);
        c.rig.scale.set(dirSign * CHAR.scale * c.sx, CHAR.scale * c.sy);
        const flashing = c.flashLeft > 0;
        if (flashing !== c.flashing) {
          c.rig.filters = flashing ? [c.flash] : null;
          c.flashing = flashing;
        }
        c.rig.alpha = c.blinkLeft > 0 && Math.floor(c.blinkLeft * 12) % 2 === 0 ? 0.35 : 1;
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
    // gun kick on a shot, 0..1
    recoil(id, amount = 1) {
      if (characters[id]) characters[id].recoil = amount;
    },
    // -1 (left edge of the screen) .. 1 (right edge), for stereo sound
    screenPan(x) {
      const half = viewHalfSize(camera.zoom).w;
      return Math.max(-1, Math.min(1, (x - camera.x) / half));
    },
    // debug / tests: a character's screen position (CSS px) and foot offsets
    debugRig(id) {
      const c = characters[id];
      if (!c || !c.rig.visible) return null;
      const g = c.rig.getGlobalPosition();
      const r = app.view.getBoundingClientRect();
      return {
        x: r.left + (g.x / WIDTH) * r.width,
        y: r.top + (g.y / HEIGHT) * r.height,
        feet: c.feet.map((f) => ({ x: f.x, y: f.y })),
      };
    },
    // lowest visible height in meters (death effects at the bottom edge)
    screenBottom() {
      return camera.y - viewHalfSize(camera.zoom).h;
    },
  };
}
