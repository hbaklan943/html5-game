// Wire format shared by client and server. JSON over WebSocket for now;
// everything goes through encode/decode here so the transport (or a binary
// format) can be swapped later without touching game code.
//
// client -> server
//   { t: "join", mode: "quick" | "create" | "join", room?: code, name }
//   { t: "ready", v: bool }                   lobby: ready; after a match: rematch
//   { t: "i", s: firstSeq, k: [inputBits...] } inputs of consecutive ticks
//                                             (one per 60 Hz tick), one message per frame
//   { t: "ping", c: clientTimeMs }
// server -> client
//   { t: "welcome", id, room }
//   { t: "room", code, quick, phase, max, players: [{ id, name, ready }] }   on any change
//   { t: "error", code: "not_found" | "full" | "in_progress" | "bad_code" }
//   { t: "snap", tick, phase, epoch, winner, cd, as, players: [...], bullets: [...],
//     ev: [...] }                              sim events since the last snapshot
//                                             (encodeEvent), for sounds/effects
//   { t: "pong", c }

export const SNAPSHOT_EVERY_TICKS = 1; // snapshots at the full 60 Hz (~250 bytes each)
export const MAX_INPUT_BITS = 31;
export const MAX_INPUTS_PER_MESSAGE = 20;

export const PHASE_WAITING = "waiting"; // one player in the room
export const PHASE_LOBBY = "lobby"; // 2-4 players; private: all ready, quick: short timer
export const PHASE_COUNTDOWN = "countdown"; // cd = ticks until the round starts
export const PHASE_PLAYING = "playing";
export const PHASE_ENDED = "ended"; // ready = wants a rematch
export const COUNTDOWN_SECONDS = 3;
export const MAX_NAME_LENGTH = 16;

export function cleanName(name, fallback) {
  const s = String(name ?? "")
    .replace(/[\u0000-\u001f\u007f<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME_LENGTH);
  return s || fallback;
}

export function cleanRoomCode(code) {
  return String(code ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 12);
}

// ack: last input seq applied; queue/target: that player's server input queue
// length and the length it should be (used by the client's time dilation)
export function encodePlayer(s, ack, queue, target) {
  return [
    s.id,
    s.x,
    s.y,
    s.vx,
    s.vy,
    s.dir ? 1 : 0,
    s.stamina,
    s.health,
    s.onGround ? 1 : 0,
    s.upHeld ? 1 : 0,
    s.shootHeld ? 1 : 0,
    s.cooldown,
    s.dropPlatform,
    ack,
    queue,
    target,
    s.eliminated ? 1 : 0,
  ];
}

export function decodePlayer(a) {
  return {
    id: a[0],
    x: a[1],
    y: a[2],
    vx: a[3],
    vy: a[4],
    dir: a[5] === 1,
    stamina: a[6],
    health: a[7],
    onGround: a[8] === 1,
    upHeld: a[9] === 1,
    shootHeld: a[10] === 1,
    cooldown: a[11],
    dropPlatform: a[12],
    ack: a[13],
    queue: a[14],
    queueTarget: a[15],
    eliminated: a[16] === 1,
  };
}

// Sim events (see sim.step) as short arrays. Positions are rounded: they
// only place effects, they never feed back into the simulation.
const r2 = (v) => Math.round(v * 100) / 100;
export function encodeEvent(e) {
  switch (e.type) {
    case "shot":
      return ["s", e.owner, r2(e.x), r2(e.y), e.vx];
    case "hit":
      return ["h", e.target, e.owner, e.seq, r2(e.x), r2(e.y), e.dir];
    case "jump":
      return ["j", e.id, r2(e.x), r2(e.y), e.double ? 1 : 0];
    case "land":
      return ["l", e.id, r2(e.x), r2(e.y), r2(e.speed)];
    case "death":
      return ["d", e.target, r2(e.x), r2(e.y)];
    case "win":
      return ["w", e.winner];
    default:
      return null;
  }
}

export function decodeEvent(a) {
  switch (a[0]) {
    case "s":
      return { type: "shot", owner: a[1], x: a[2], y: a[3], vx: a[4] };
    case "h":
      return { type: "hit", target: a[1], owner: a[2], seq: a[3], x: a[4], y: a[5], dir: a[6] };
    case "j":
      return { type: "jump", id: a[1], x: a[2], y: a[3], double: a[4] === 1 };
    case "l":
      return { type: "land", id: a[1], x: a[2], y: a[3], speed: a[4] };
    case "d":
      return { type: "death", target: a[1], x: a[2], y: a[3] };
    case "w":
      return { type: "win", winner: a[1] };
    default:
      return null;
  }
}

export function encodeBullet(b) {
  return [b.id, b.owner, b.seq, b.x, b.y, b.vx];
}

export function decodeBullet(a) {
  return { id: a[0], owner: a[1], seq: a[2], x: a[3], y: a[4], vx: a[5] };
}
