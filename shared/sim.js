// Shared, render-free game simulation. Runs unchanged in the browser
// (client prediction, local mode) and in Node (authoritative server).
//
// Rules of thumb for this file:
//  - No DOM, no PIXI, no timers, no Math.random. Same inputs -> same outputs.
//  - Always advanced in fixed steps of DT. Never pass a frame delta in here.
//  - planck is injected so the browser can use the global and Node can
//    require the exact same vendored file (assets/planck.js).

export const TICK_RATE = 120;
export const DT = 1 / TICK_RATE;
export const DT_MS = 1000 / TICK_RATE;

// All rates are per second so the tick rate can change without changing how
// the game feels. (The original game applied 0.92 m/s and x0.95 per 60 Hz frame.)
export const CONFIG = {
  gravity: -15,
  moveAccel: 0.92 * 60, // m/s^2 while a direction is held
  maxRunSpeed: 6,
  groundDecay: 0.95 ** 60, // velocity multiplier per second with no horizontal input
  overspeedDecay: 0.95 ** 60, // per second, when faster than maxRunSpeed (e.g. knockback)
  jumpSpeed: 11,
  maxStamina: 2, // number of jumps before touching ground again
  maxHealth: 2,
  shootCooldown: 0.2, // seconds
  bulletSpeed: 15,
  muzzleY: 0.02, // bullets leave at barrel height (barrel at mid-body), meters above centre
  knockback: 25,
  playerHalf: 0.5,
  bulletHalfX: 0.4,
  bulletHalfY: 0.12,
  // one-way platform tolerance: how far the feet may sink below the platform
  // top and still be pushed back up instead of falling through
  landingTolerance: 0.25,
  groundEpsilon: 0.06,
  killY: 0,
  killMinX: -15,
  killMaxX: 45,
  bulletMinX: -10,
  bulletMaxX: 40,
};

// per-tick versions of the rates above
const MOVE_ACCEL_PER_TICK = CONFIG.moveAccel * DT;
const GROUND_DECAY_PER_TICK = CONFIG.groundDecay ** DT;
const OVERSPEED_DECAY_PER_TICK = CONFIG.overspeedDecay ** DT;
const SHOOT_COOLDOWN_TICKS = Math.round(CONFIG.shootCooldown * TICK_RATE);

export const PLATFORM_HALF_W = 5;
export const PLATFORM_HALF_H = 0.5;
export const PLATFORMS = [
  { x: 22.5, y: 10.5 },
  { x: 7.5, y: 10.5 },
  { x: 15, y: 6.5 },
];

// 1 red, 2 blue, 3 green, 4 yellow. Odd ids start on the right facing left.
export const SPAWNS = {
  1: { x: 19, y: 15, dir: false },
  2: { x: 11, y: 15, dir: true },
  3: { x: 25, y: 15, dir: false },
  4: { x: 5, y: 15, dir: true },
};
export const MAX_PLAYERS = 4;
export const ALL_PLAYER_IDS = [1, 2, 3, 4];
export const PLAYER_IDS = [1, 2]; // default (local two-player mode)

// Inputs travel as a small bitmask.
export const IN_LEFT = 1;
export const IN_RIGHT = 2;
export const IN_UP = 4;
export const IN_DOWN = 8;
export const IN_SHOOT = 16;

// endsMatch: false for client-side prediction; only the server decides who won.
// Free for all: a player who runs out of lives is eliminated (out of the
// world, watching); the last one standing wins.
export function createSim(planck, { playerIds = PLAYER_IDS, endsMatch = true } = {}) {
  const world = planck.World({ gravity: planck.Vec2(0, CONFIG.gravity) });
  const players = new Map(); // id -> player
  let bullets = []; // { id, owner, seq, x, y, vx }
  let nextBulletId = 1;
  let tick = 0;
  let winner = 0;
  let events = [];

  PLATFORMS.forEach((p, index) => {
    const body = world.createBody({ position: planck.Vec2(p.x, p.y), userData: { platform: index } });
    body.createFixture(planck.Box(PLATFORM_HALF_W, PLATFORM_HALF_H), 0);
  });

  for (const id of playerIds) {
    const body = world.createBody({
      type: "dynamic",
      fixedRotation: true,
      allowSleep: false,
      position: planck.Vec2(SPAWNS[id].x, SPAWNS[id].y),
      userData: { playerId: id },
    });
    body.createFixture({
      shape: planck.Box(CONFIG.playerHalf, CONFIG.playerHalf),
      density: 1,
      friction: 0,
    });
    const player = {
      id,
      body,
      input: 0,
      dir: SPAWNS[id].dir,
      stamina: CONFIG.maxStamina,
      health: CONFIG.maxHealth,
      onGround: false,
      upHeld: false,
      shootHeld: false,
      cooldown: 0,
      // index of the platform the player is dropping through (down key),
      // -1 if none. Stays set until the player is fully below it, so a short
      // tap on "down" is enough to fall through.
      dropPlatform: -1,
      eliminated: false,
    };
    players.set(id, player);
  }

  // One-way platforms and "no player vs player collision".
  world.on("pre-solve", (contact) => {
    const a = contact.getFixtureA().getBody();
    const b = contact.getFixtureB().getBody();
    const platform = a.isStatic() ? a : b.isStatic() ? b : null;
    const other = platform === a ? b : a;
    if (!platform || !other.isDynamic()) {
      contact.setEnabled(false);
      return;
    }
    const player = players.get(other.getUserData().playerId);
    const feet = other.getPosition().y - CONFIG.playerHalf;
    const top = platform.getPosition().y + PLATFORM_HALF_H;
    if (
      player.input & IN_DOWN ||
      platform.getUserData().platform === player.dropPlatform ||
      other.getLinearVelocity().y > 0 ||
      feet < top - CONFIG.landingTolerance
    ) {
      contact.setEnabled(false);
    }
  });

  function respawn(player) {
    const s = SPAWNS[player.id];
    player.body.setPosition(planck.Vec2(s.x, s.y));
    player.body.setLinearVelocity(planck.Vec2(0, 0));
    player.dir = s.dir;
    player.stamina = CONFIG.maxStamina;
    player.onGround = false;
    player.cooldown = 0;
    player.dropPlatform = -1;
  }

  function applyInput(player) {
    const inp = player.input;
    const vel = player.body.getLinearVelocity();
    let vx = vel.x;
    let vy = vel.y;
    const left = (inp & IN_LEFT) !== 0;
    const right = (inp & IN_RIGHT) !== 0;
    const wish = right && !left ? 1 : left && !right ? -1 : 0;

    if (wish !== 0) {
      player.dir = wish > 0;
      if (vx * wish < CONFIG.maxRunSpeed) {
        vx += wish * MOVE_ACCEL_PER_TICK;
        if (vx * wish > CONFIG.maxRunSpeed) vx = wish * CONFIG.maxRunSpeed;
      } else {
        // keep knockback momentum, bleed it off gradually
        vx *= OVERSPEED_DECAY_PER_TICK;
      }
    } else {
      vx *= GROUND_DECAY_PER_TICK;
    }

    if ((inp & IN_DOWN) !== 0 && player.onGround) {
      player.dropPlatform = groundPlatform(player);
    }

    const up = (inp & IN_UP) !== 0;
    if (up && !player.upHeld && player.stamina > 0) {
      const pos = player.body.getPosition();
      events.push({ type: "jump", id: player.id, x: pos.x, y: pos.y, double: !player.onGround });
      vy = CONFIG.jumpSpeed;
      player.stamina -= 1;
      player.onGround = false;
    }
    player.upHeld = up;

    player.body.setLinearVelocity(planck.Vec2(vx, vy));

    if (player.cooldown > 0) player.cooldown -= 1;
    const shoot = (inp & IN_SHOOT) !== 0;
    if (shoot && !player.shootHeld && player.cooldown === 0) {
      const pos = player.body.getPosition();
      const dirSign = player.dir ? 1 : -1;
      const bullet = {
        id: nextBulletId++,
        owner: player.id,
        seq: player.seq ?? 0,
        x: pos.x,
        y: pos.y + CONFIG.muzzleY,
        vx: dirSign * CONFIG.bulletSpeed,
      };
      bullets.push(bullet);
      player.cooldown = SHOOT_COOLDOWN_TICKS;
      events.push({ type: "shot", owner: player.id, x: bullet.x, y: bullet.y, vx: bullet.vx });
    }
    player.shootHeld = shoot;
  }

  // index of the platform the player is standing on, -1 if none
  function groundPlatform(player) {
    const pos = player.body.getPosition();
    const feet = pos.y - CONFIG.playerHalf;
    return PLATFORMS.findIndex(
      (p) =>
        Math.abs(feet - (p.y + PLATFORM_HALF_H)) < CONFIG.groundEpsilon &&
        Math.abs(pos.x - p.x) < PLATFORM_HALF_W + CONFIG.playerHalf
    );
  }

  function computeGround(player) {
    if (player.dropPlatform !== -1) {
      // done dropping once the head is below the platform's bottom
      const plat = PLATFORMS[player.dropPlatform];
      const pos = player.body.getPosition();
      const passed = pos.y + CONFIG.playerHalf < plat.y - PLATFORM_HALF_H;
      const offSide = Math.abs(pos.x - plat.x) >= PLATFORM_HALF_W + CONFIG.playerHalf;
      if (passed || offSide) player.dropPlatform = -1;
    }
    const vy = player.body.getLinearVelocity().y;
    if (vy > 0.01 || (player.input & IN_DOWN) !== 0) return false;
    const index = groundPlatform(player);
    return index !== -1 && index !== player.dropPlatform;
  }

  function stepBullets() {
    const kept = [];
    for (const b of bullets) {
      b.x += b.vx * DT;
      if (b.x < CONFIG.bulletMinX || b.x > CONFIG.bulletMaxX) continue;
      let hit = false;
      for (const p of players.values()) {
        if (p.id === b.owner || p.eliminated) continue;
        const pos = p.body.getPosition();
        if (
          Math.abs(b.x - pos.x) < CONFIG.playerHalf + CONFIG.bulletHalfX &&
          Math.abs(b.y - pos.y) < CONFIG.playerHalf + CONFIG.bulletHalfY
        ) {
          const v = p.body.getLinearVelocity();
          const push = b.vx > 0 ? CONFIG.knockback : -CONFIG.knockback;
          p.body.setLinearVelocity(planck.Vec2(v.x + push, v.y));
          events.push({ type: "hit", target: p.id, owner: b.owner, seq: b.seq, x: b.x, y: b.y, dir: Math.sign(b.vx) });
          hit = true;
          break;
        }
      }
      if (!hit) kept.push(b);
    }
    bullets = kept;
  }

  function eliminate(p) {
    p.eliminated = true;
    p.health = 0;
    p.body.setLinearVelocity(planck.Vec2(0, 0));
    p.body.setActive(false); // out of the physics world until reset()
  }

  // last one standing wins (only once the match has at least two players)
  function checkWinner(lastOut) {
    if (!endsMatch || winner || playerIds.length < 2) return;
    const alive = [...players.values()].filter((p) => !p.eliminated);
    if (alive.length > 1) return;
    winner = alive[0]?.id ?? lastOut ?? 0;
    if (winner) events.push({ type: "win", winner });
  }

  const active = () => [...players.values()].filter((p) => !p.eliminated);

  return {
    get tick() {
      return tick;
    },
    get winner() {
      return winner;
    },
    get bullets() {
      return bullets;
    },
    players,

    // inputs: { [playerId]: bitmask }, seqs: optional { [playerId]: input seq }
    // Returns what happened this tick (for sounds and effects; no game state):
    //   shot {owner,x,y,vx}  hit {target,owner,seq,x,y,dir}  jump {id,x,y,double}
    //   land {id,x,y,speed}  death {target,x,y}  win {winner}
    step(inputs, seqs) {
      events = [];
      if (winner) return events;
      for (const p of active()) {
        p.input = inputs[p.id] ?? 0;
        if (seqs) p.seq = seqs[p.id];
        applyInput(p);
      }
      const fallSpeed = new Map();
      for (const p of active()) fallSpeed.set(p.id, -p.body.getLinearVelocity().y);
      world.step(DT, 8, 3);
      for (const p of active()) {
        const wasOnGround = p.onGround;
        p.onGround = computeGround(p);
        if (p.onGround) p.stamina = CONFIG.maxStamina;
        if (p.onGround && !wasOnGround) {
          const pos = p.body.getPosition();
          events.push({ type: "land", id: p.id, x: pos.x, y: pos.y, speed: fallSpeed.get(p.id) });
        }
      }
      stepBullets();
      for (const p of active()) {
        const pos = p.body.getPosition();
        if (pos.y < CONFIG.killY || pos.x < CONFIG.killMinX || pos.x > CONFIG.killMaxX) {
          p.health -= 1;
          events.push({ type: "death", target: p.id, x: pos.x, y: pos.y });
          if (p.health <= 0 && endsMatch) {
            eliminate(p);
            checkWinner(p.id);
          } else {
            respawn(p);
          }
        }
      }
      tick += 1;
      return events;
    },

    // a player left mid-match: gone for good; may decide the winner
    removePlayer(id) {
      const p = players.get(id);
      if (!p) return [];
      events = [];
      world.destroyBody(p.body);
      players.delete(id);
      checkWinner(id);
      return events;
    },

    reset() {
      for (const p of players.values()) {
        p.eliminated = false;
        p.body.setActive(true);
        respawn(p);
        p.health = CONFIG.maxHealth;
        p.upHeld = false;
        p.shootHeld = false;
        p.input = 0;
      }
      bullets = [];
      winner = 0;
      tick = 0;
    },

    getPlayerState(id) {
      const p = players.get(id);
      const pos = p.body.getPosition();
      const vel = p.body.getLinearVelocity();
      return {
        id,
        x: pos.x,
        y: pos.y,
        vx: vel.x,
        vy: vel.y,
        dir: p.dir,
        stamina: p.stamina,
        health: p.health,
        onGround: p.onGround,
        upHeld: p.upHeld,
        shootHeld: p.shootHeld,
        cooldown: p.cooldown,
        dropPlatform: p.dropPlatform,
        eliminated: p.eliminated,
      };
    },

    setPlayerState(s) {
      const p = players.get(s.id);
      p.body.setPosition(planck.Vec2(s.x, s.y));
      p.body.setLinearVelocity(planck.Vec2(s.vx, s.vy));
      p.body.setAwake(true);
      p.dir = s.dir;
      p.stamina = s.stamina;
      p.health = s.health;
      p.onGround = s.onGround;
      p.upHeld = s.upHeld;
      p.shootHeld = s.shootHeld;
      p.cooldown = s.cooldown;
      p.dropPlatform = s.dropPlatform;
      if (!!s.eliminated !== p.eliminated) {
        p.eliminated = !!s.eliminated;
        p.body.setActive(!p.eliminated);
      }
    },
  };
}
