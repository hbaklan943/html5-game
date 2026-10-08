// Wire format shared by client and server. JSON over WebSocket for now;
// everything goes through encode/decode here so the transport (or a binary
// format) can be swapped later without touching game code.
//
// client -> server
//   { t: "join", room?: string }
//   { t: "i", s: firstSeq, k: [inputBits...] } inputs of consecutive ticks
//                                             (one per 60 Hz tick), one message per frame
//   { t: "ping", c: clientTimeMs }
//   { t: "rematch" }
// server -> client
//   { t: "welcome", id, room }
//   { t: "snap", tick, phase, epoch, winner, players: [...], bullets: [...] }
//   { t: "pong", c }
//   { t: "full" }                             room already has two players

export const SNAPSHOT_EVERY_TICKS = 2; // 60 Hz sim -> 30 Hz snapshots
export const MAX_INPUT_BITS = 31;
export const MAX_INPUTS_PER_MESSAGE = 20;

export const PHASE_WAITING = "waiting";
export const PHASE_PLAYING = "playing";
export const PHASE_ENDED = "ended";

export function encodePlayer(s, ack) {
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
    ack,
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
    ack: a[12],
  };
}

export function encodeBullet(b) {
  return [b.id, b.owner, b.seq, b.x, b.y, b.vx];
}

export function decodeBullet(a) {
  return { id: a[0], owner: a[1], seq: a[2], x: a[3], y: a[4], vx: a[5] };
}
