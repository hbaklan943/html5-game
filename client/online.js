/* global planck */
import { createSim, DT_MS, CONFIG } from "../shared/sim.js";
import { PHASE_PLAYING, PHASE_WAITING, PHASE_ENDED, decodePlayer, decodeBullet } from "../shared/protocol.js";
import { KEYMAP_ANY } from "./input.js";
import { lerpPlayer } from "./local.js";

// Online mode against the authoritative server.
//
//  - Local player: client-side prediction. Every 60 Hz tick the input is sent
//    to the server AND applied to a local one-player sim right away. When a
//    snapshot arrives, the local sim is reset to the server's state for the
//    last input the server processed (ack) and the not-yet-acked inputs are
//    replayed on top (reconciliation). Any visual jump is smoothed out.
//  - Remote player: interpolated between snapshots, shown INTERP_DELAY_MS in
//    the past so there is always a snapshot on both sides.
//  - Bullets are server-owned. Your own shots appear instantly as "ghosts"
//    that are tied to the server bullet by input seq; enemy bullets are
//    interpolated together with the enemy.

const INTERP_DELAY_MS = 100;
const SNAP_CORRECTION_M = 3; // larger prediction errors are snapped, not smoothed
const CORRECTION_HALF_LIFE_MS = 60;
const PING_INTERVAL_MS = 1000;

export function startOnline(view, hud, keyboard, { room }) {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${proto}//${location.host}/ws`);

  let myId = 0;
  let roomCode = "";
  let predict = null; // one-player sim for the local player
  let phase = "connecting";
  let epoch = -1;
  let winner = 0;
  let seq = 0;
  let pending = []; // inputs not yet acked by the server: { seq, bits }
  let prevLocal = null; // predicted local state, previous and current tick
  let curLocal = null;
  const offset = { x: 0, y: 0 }; // visual correction after reconciliation
  let acc = 0;
  let outbox = []; // inputs produced this frame, sent together in one message
  let outboxFirstSeq = 0;

  const snaps = []; // { time, players: Map, bullets }
  let clockOffset = null; // estimated serverTime - performance.now()
  let rtt = 100;
  let ghosts = []; // own predicted bullets: { seq, x, y, vx, born, confirmed }

  const send = (msg) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(msg));

  ws.addEventListener("open", () => {
    send({ t: "join", room });
    setInterval(() => send({ t: "ping", c: performance.now() }), PING_INTERVAL_MS);
  });
  ws.addEventListener("close", () => {
    phase = "disconnected";
  });
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.t === "snap") onSnapshot(msg);
    else if (msg.t === "pong") rtt = rtt * 0.8 + (performance.now() - msg.c) * 0.2;
    else if (msg.t === "welcome") {
      myId = msg.id;
      roomCode = msg.room;
      predict = createSim(planck, { playerIds: [myId], endsMatch: false });
      const url = new URL(location.href);
      url.searchParams.set("room", roomCode);
      history.replaceState(null, "", url);
    } else if (msg.t === "full") {
      phase = "full";
    }
  });

  // read-only peek for debugging in the devtools console: __net
  window.__net = {
    get state() {
      return { myId, roomCode, phase, epoch, rtt, pending: pending.length, offset: { ...offset }, local: curLocal, ghosts: ghosts.length, snaps: snaps.length };
    },
  };

  hud.setRestartLabel("Rovans");
  hud.onRestart(() => send({ t: "rematch" }));

  function onSnapshot(msg) {
    const now = performance.now();
    const time = msg.tick * DT_MS;
    // Clock sync: track serverTime - localTime. Snapshots that arrive late
    // only nudge it, early ones pull it quickly (they are closer to the truth).
    const sample = time - now;
    if (clockOffset === null || Math.abs(sample - clockOffset) > 1000) clockOffset = sample;
    else clockOffset += (sample - clockOffset) * (sample > clockOffset ? 0.2 : 0.02);

    const players = new Map(msg.players.map((a) => [a[0], decodePlayer(a)]));
    const bullets = msg.bullets.map(decodeBullet);
    snaps.push({ time, players, bullets });
    while (snaps.length > 2 && snaps[1].time < estServerNow(now) - INTERP_DELAY_MS - 500) snaps.shift();

    phase = msg.phase;
    winner = msg.winner;
    for (const id of [1, 2]) hud.setHealth(id, players.get(id)?.health);

    const me = players.get(myId);
    if (!me || !predict) return;

    if (msg.epoch !== epoch) {
      // round (re)started: drop all prediction history
      epoch = msg.epoch;
      ghosts = [];
      offset.x = offset.y = 0;
      prevLocal = curLocal = null;
    }

    reconcile(me);

    // match own ghosts with server bullets via the input seq that fired them
    const ownSeqs = new Set(bullets.filter((b) => b.owner === myId).map((b) => b.seq));
    ghosts = ghosts.filter((g) => {
      if (ownSeqs.has(g.seq)) {
        g.confirmed = true;
        return true;
      }
      if (g.confirmed) return false; // server bullet is gone (hit / out of map)
      return now - g.born < rtt * 2 + 300; // never confirmed: server rejected it
    });
  }

  function reconcile(me) {
    const before = curLocal;
    predict.setPlayerState(me);
    pending = pending.filter((p) => p.seq > me.ack);
    // keep the state one tick before the end too, so render interpolation
    // between ticks continues smoothly across a reconcile
    let beforeLast = predict.getPlayerState(myId);
    if (phase === PHASE_PLAYING) {
      for (const p of pending) {
        beforeLast = predict.getPlayerState(myId);
        predict.step({ [myId]: p.bits });
      }
    }
    const after = predict.getPlayerState(myId);
    if (before) {
      offset.x += before.x - after.x;
      offset.y += before.y - after.y;
      if (Math.hypot(offset.x, offset.y) > SNAP_CORRECTION_M) offset.x = offset.y = 0;
    }
    prevLocal = pending.length > 0 ? beforeLast : after;
    curLocal = after;
  }

  function localTick() {
    const bits = keyboard.bits(KEYMAP_ANY);
    keyboard.endTick();
    if (!predict || phase !== PHASE_PLAYING || !curLocal) return;
    seq += 1;
    outbox.push(bits);
    if (outbox.length === 1) outboxFirstSeq = seq;
    pending.push({ seq, bits });
    if (pending.length > 240) pending.shift(); // server stopped acking; reconcile will fix up

    const events = predict.step({ [myId]: bits }, { [myId]: seq });
    for (const e of events) {
      if (e.type === "shot") {
        ghosts.push({ seq, x: e.x, y: e.y, vx: e.vx, born: performance.now(), confirmed: false });
      }
    }
    prevLocal = curLocal;
    curLocal = predict.getPlayerState(myId);
  }

  function estServerNow(now) {
    return now + (clockOffset ?? 0);
  }

  // Remote entities at renderTime, interpolated between bracketing snapshots.
  function sampleRemote(renderTime) {
    if (snaps.length === 0) return { players: [], bullets: [] };
    let i = snaps.length - 1;
    while (i > 0 && snaps[i].time > renderTime) i--;
    const a = snaps[i];
    const b = snaps[i + 1];
    const t = b ? Math.min(1, Math.max(0, (renderTime - a.time) / (b.time - a.time))) : 0;

    const players = [];
    for (const pa of a.players.values()) {
      if (pa.id === myId) continue;
      const pb = b?.players.get(pa.id);
      players.push(pb ? lerpPlayer(pa, pb, t) : pa);
    }
    const dt = Math.max(0, renderTime - a.time) / 1000;
    const bullets = a.bullets
      .filter((bl) => bl.owner !== myId)
      .map((bl) => ({ x: bl.x + bl.vx * dt, y: bl.y, vx: bl.vx }));
    return { players, bullets };
  }

  let lastFrame = performance.now();
  view.app.ticker.add(() => {
    const now = performance.now();
    const frameMs = now - lastFrame;
    lastFrame = now;

    // real elapsed time (Pixi's deltaMS is clamped at 100 ms, which would
    // make slow machines produce fewer than 60 inputs per second)
    acc = Math.min(acc + frameMs, 250);
    while (acc >= DT_MS) {
      localTick();
      acc -= DT_MS;
    }
    if (outbox.length > 0) {
      send({ t: "i", s: outboxFirstSeq, k: outbox });
      outbox = [];
    }

    const decay = Math.pow(0.5, frameMs / CORRECTION_HALF_LIFE_MS);
    offset.x *= decay;
    offset.y *= decay;

    const remote = sampleRemote(estServerNow(now) - INTERP_DELAY_MS);
    const players = remote.players;
    if (curLocal) {
      const l = lerpPlayer(prevLocal, curLocal, acc / DT_MS);
      players.push({ ...l, x: l.x + offset.x, y: l.y + offset.y });
    } else {
      const latest = snaps[snaps.length - 1]?.players.get(myId);
      if (latest) players.push(latest);
    }

    const bullets = remote.bullets;
    for (const g of ghosts) {
      bullets.push({ x: g.x + (g.vx * (now - g.born)) / 1000, y: g.y, vx: g.vx });
    }
    // own server bullets without a ghost (e.g. after a reload)
    const latest = snaps[snaps.length - 1];
    if (latest) {
      const ghostSeqs = new Set(ghosts.map((g) => g.seq));
      const dt = (now - (latest.time - (clockOffset ?? 0))) / 1000;
      for (const bl of latest.bullets) {
        if (bl.owner === myId && !ghostSeqs.has(bl.seq)) {
          bullets.push({ x: bl.x + bl.vx * dt, y: bl.y, vx: bl.vx });
        }
      }
    }
    view.draw(
      players,
      bullets.filter((b) => b.x > CONFIG.bulletMinX && b.x < CONFIG.bulletMaxX)
    );

    hud.showWinner(phase === PHASE_ENDED ? winner : 0, winner === myId ? " (Sen)" : "");
    hud.setStatus(statusText());
  });

  function statusText() {
    const you = myId === 1 ? "Kirmizi" : myId === 2 ? "Mavi" : "";
    switch (phase) {
      case "connecting":
        return "Sunucuya baglaniliyor...";
      case "disconnected":
        return "Baglanti koptu. Sayfayi yenile.";
      case "full":
        return "Oda dolu.";
      case PHASE_WAITING:
        return `Rakip bekleniyor... Oda: ${roomCode} (bu sayfanin linkini paylas)`;
      default:
        return `Sen: ${you} | Oda: ${roomCode} | Ping: ${Math.round(rtt)} ms`;
    }
  }
}
