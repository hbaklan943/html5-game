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
//   { t: "snap", tick, phase, epoch, winner, players: [...], bullets: [...],
//     hits: [[owner, seq], ...] }              bullets that hit since last snap
//   { t: "pong", c }
//   { t: "full" }                             room already has two players

export const SNAPSHOT_EVERY_TICKS = 1; // snapshots at the full 60 Hz (~250 bytes each)
export const MAX_INPUT_BITS = 31;
export const MAX_INPUTS_PER_MESSAGE = 20;

export const PHASE_WAITING = "waiting";
export const PHASE_PLAYING = "playing";
export const PHASE_ENDED = "ended";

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
  };
}

export function encodeBullet(b) {
  return [b.id, b.owner, b.seq, b.x, b.y, b.vx];
}

export function decodeBullet(a) {
  return { id: a[0], owner: a[1], seq: a[2], x: a[3], y: a[4], vx: a[5] };
}
