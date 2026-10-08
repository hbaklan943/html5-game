/* global planck */
import { createSim, DT_MS, CONFIG, ALL_PLAYER_IDS } from "../shared/sim.js";
import {
  PHASE_PLAYING,
  decodePlayer,
  decodeBullet,
  decodeEvent,
} from "../shared/protocol.js";
import { KEYMAP_ANY } from "./input.js";
import { lerpPlayer } from "./local.js";

// Online mode against the authoritative server.
//
//  - Local player: client-side prediction. Every 60 Hz tick the input is sent
//    to the server AND applied to a local one-player sim right away. When a
//    snapshot arrives, the local sim is reset to the server's state for the
//    last input the server processed (ack) and the not-yet-acked inputs are
//    replayed on top (reconciliation). Any visual jump is smoothed out.
//  - Remote player: interpolated between snapshots, shown a little in the
//    past so there is always a snapshot on both sides. How far in the past
//    adapts to the measured snapshot arrival jitter.
//  - Time dilation: the server reports how many of our inputs are waiting in
//    its queue. Every queued input is latency the opponent sees, so the
//    client ticks a few percent slower when the queue is too long and a few
//    percent faster when it is about to run dry.
//  - Bullets are server-owned. Your own shots appear instantly as "ghosts"
//    that are tied to the server bullet by input seq; enemy bullets are
//    interpolated together with the enemy.

// how much of the measured arrival jitter to cover by waiting (interpolation)
// rather than guessing (extrapolation)
const INTERP_JITTER_FACTOR = 1;
const MAX_INTERP_DELAY_MS = 250;
// If the next snapshot is late, keep the opponent moving along its last
// velocity for at most this long instead of freezing it.
const MAX_EXTRAPOLATE_MS = 50;
const MAX_SLOWDOWN = 0.08; // client tick rate may drop up to 8% to drain the server queue
const MAX_SPEEDUP = 0.06;
const MAX_CATCHUP_MS = 100;
const SNAP_CORRECTION_M = 3; // larger prediction errors are snapped, not smoothed
const CORRECTION_HALF_LIFE_MS = 60;
const PING_INTERVAL_MS = 1000;
const RTT_SAMPLES = 5;

// mode: "quick" | "create" | "join"; ui: client/ui.js
// onLeave(): the player left (back to the menu); onFail(errorCode): could not join.
// Returns { stop } (everything this session started is torn down).
export function startOnline(view, hud, keyboard, feedback, { mode, room, name, ui, onMe, onLeave, onFail }) {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${proto}//${location.host}/ws`);

  let myId = 0;
  let roomCode = "";
  let predict = null; // one-player sim for the local player
  let phase = "connecting";
  let epoch = -1;
  let winner = 0;
  let countdown = 0; // ticks left before the round starts
  let autoStart = 0; // quick-match lobby: ticks until the countdown starts
  let spectating = false; // we are out of lives: watching the others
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
  // Round trip: median of the last few pings, so one late pong (e.g. while
  // the page is still loading and the main thread is busy) does not show.
  let rtt = 100;
  let rttMeasured = false;
  const rttSamples = [];
  let ghosts = []; // own predicted bullets: { seq, x, y, vx, born, confirmed }
  let drawnRemote = null; // last drawn positions (debug / latency tests)
  let drawnLocal = null;
  let interpDelay = 100; // ms behind the estimated server time we draw the opponent
  let lateness = 0; // decaying max of how late snapshots arrive, ms
  let queueAvg = 0; // smoothed server-side queue length of our inputs
  let queueTarget = 2;
  let tickScale = 1; // >1: ticks slower than real time (time dilation)
  let fps = 60;
  let debug = new URLSearchParams(location.search).has("debug");
  const onKey = (e) => {
    if (e.code === "F3") {
      e.preventDefault();
      debug = !debug;
    }
  };
  window.addEventListener("keydown", onKey);

  const send = (msg) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(msg));

  ws.addEventListener("open", () => {
    send({ t: "join", mode, room, name });
    // ping often while the estimate is still forming, then once a second
    let pings = 0;
    const ping = () => {
      if (leaving) return;
      send({ t: "ping", c: performance.now() });
      pings += 1;
      pingTimer = setTimeout(ping, pings < RTT_SAMPLES * 2 ? 250 : PING_INTERVAL_MS);
    };
    ping();
  });
  let leaving = false;
  let pingTimer = 0;
  ws.addEventListener("close", () => {
    phase = "disconnected";
    if (!leaving) ui.showMessage("Bağlantı", "Bağlantı koptu", "Sunucuyla bağlantı kesildi.");
  });
  ui.bindRoom({
    ready: (v) => send({ t: "ready", v }),
    leave: () => {
      stop();
      onLeave?.();
    },
  });
  ws.addEventListener("message", (ev) => {
    if (leaving) return;
    const msg = JSON.parse(ev.data);
    if (msg.t === "snap") onSnapshot(msg);
    else if (msg.t === "pong") {
      rttSamples.push(performance.now() - msg.c);
      if (rttSamples.length > RTT_SAMPLES) rttSamples.shift();
      const sorted = [...rttSamples].sort((x, y) => x - y);
      rtt = sorted[Math.floor(sorted.length / 2)];
      rttMeasured = true;
    }
    else if (msg.t === "welcome") {
      myId = msg.id;
      roomCode = msg.room;
      hud.setYou(myId);
      ui.setMe(myId);
      onMe?.(myId);
      predict = createSim(planck, { playerIds: [myId], endsMatch: false });
      const url = new URL(location.href);
      url.searchParams.set("room", roomCode);
      history.replaceState(null, "", url);
    } else if (msg.t === "room") {
      ui.setRoom(msg);
      for (const p of msg.players) hud.setName(p.id, p.name);
    } else if (msg.t === "error") {
      stop();
      onFail?.(msg.code);
    }
  });

  // read-only peek for debugging in the devtools console: __net
  window.__net = {
    get state() {
      return {
        myId,
        roomCode,
        phase,
        epoch,
        rtt,
        pending: pending.length,
        offset: { ...offset },
        local: curLocal,
        ghosts: ghosts.length,
        snaps: snaps.length,
        drawnRemote,
        drawnLocal,
        dbg: { interpDelay, lateness, queueAvg, queueTarget, tickScale, fps },
      };
    },
  };


  function onSnapshot(msg) {
    const now = performance.now();
    const time = msg.tick * DT_MS;
    // Clock sync: track serverTime - localTime. Snapshots that arrive late
    // only nudge it, early ones pull it quickly (they are closer to the truth).
    const sample = time - now;
    if (clockOffset === null || Math.abs(sample - clockOffset) > 1000) clockOffset = sample;
    else clockOffset += (sample - clockOffset) * (sample > clockOffset ? 0.2 : 0.02);

    // Interpolation delay = how late snapshots tend to arrive (jitter). On a
    // LAN that is a few ms; anything missing is covered by short
    // extrapolation. Changed slowly so the opponent never visibly jumps.
    lateness = Math.max(clockOffset - sample, lateness * 0.99);
    const targetDelay = Math.min(MAX_INTERP_DELAY_MS, lateness * INTERP_JITTER_FACTOR);
    interpDelay += (targetDelay - interpDelay) * 0.02;

    const players = new Map(msg.players.map((a) => [a[0], decodePlayer(a)]));
    const events = (msg.ev ?? []).map(decodeEvent).filter(Boolean);
    // Effects: our own shots, jumps and landings were already shown when we
    // predicted them; everything else (hits, deaths, the opponent) comes
    // from the server.
    for (const e of events) {
      const ownPredicted = (e.type === "shot" && e.owner === myId) || ((e.type === "jump" || e.type === "land") && e.id === myId);
      if (!ownPredicted) feedback.handle(e);
    }
    const bullets = msg.bullets.map(decodeBullet);
    snaps.push({ time, players, bullets });
    while (snaps.length > 2 && snaps[1].time < estServerNow(now) - interpDelay - 500) snaps.shift();

    phase = msg.phase;
    winner = msg.winner;
    countdown = msg.cd ?? 0;
    autoStart = msg.as ?? 0;
    for (const id of ALL_PLAYER_IDS) {
      const p = players.get(id);
      hud.setHealth(id, p ? (p.eliminated ? 0 : p.health) : undefined);
    }
    spectating = !!players.get(myId)?.eliminated;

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

    if (phase === PHASE_PLAYING) {
      queueAvg += (me.queue - queueAvg) * 0.05;
      queueTarget = me.queueTarget;
      const err = queueAvg - queueTarget;
      tickScale = 1 + Math.min(MAX_SLOWDOWN, Math.max(-MAX_SPEEDUP, err * 0.02));
    } else {
      tickScale = 1;
    }

    // match own ghosts with server bullets via the input seq that fired them
    const ownSeqs = new Set(bullets.filter((b) => b.owner === myId).map((b) => b.seq));
    // a point-blank hit never shows up as a bullet in any snapshot
    const ownHits = new Set(events.filter((e) => e.type === "hit" && e.owner === myId).map((e) => e.seq));
    ghosts = ghosts.filter((g) => {
      if (ownHits.has(g.seq)) return false;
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
    if (!predict || phase !== PHASE_PLAYING || !curLocal || spectating) return;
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
      // predicted: instant feedback for our own actions (deaths come from the server)
      if (e.type === "shot" || e.type === "jump" || e.type === "land") feedback.handle(e);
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
    const ahead = Math.min(MAX_EXTRAPOLATE_MS, Math.max(0, renderTime - a.time)) / 1000;
    for (const pa of a.players.values()) {
      if (pa.id === myId || pa.eliminated) continue;
      const pb = b?.players.get(pa.id);
      if (pb) {
        players.push(lerpPlayer(pa, pb, t));
      } else {
        // newest snapshot is older than renderTime: extrapolate a little
        const fall = pa.onGround ? 0 : 0.5 * CONFIG.gravity * ahead * ahead;
        players.push({ ...pa, x: pa.x + pa.vx * ahead, y: pa.y + pa.vy * ahead + fall });
      }
    }
    const dt = Math.max(0, renderTime - a.time) / 1000;
    const bullets = a.bullets
      .filter((bl) => bl.owner !== myId)
      .map((bl) => ({ x: bl.x + bl.vx * dt, y: bl.y, vx: bl.vx }));
    return { players, bullets };
  }

  // Simulation / input clock, independent of the display. It runs from a
  // ~4 ms timer, so an input leaves as soon as its tick is due instead of
  // waiting for the next frame, and inputs reach the server evenly spaced
  // even from a 60 Hz screen (no bursts -> smaller server queue).
  // Uses real elapsed time (Pixi's deltaMS is clamped at 100 ms).
  let lastPump = performance.now();
  function pump() {
    const now = performance.now();
    // After a stall (tab in background, hitch) do not try to catch up with a
    // burst of inputs: the server already filled the gap, and a large burst
    // would overflow its queue and drop inputs (e.g. a shot).
    acc = Math.min(acc + (now - lastPump), MAX_CATCHUP_MS);
    lastPump = now;
    const tickMs = DT_MS * tickScale;
    while (acc >= tickMs) {
      localTick();
      acc -= tickMs;
    }
    if (outbox.length > 0) {
      send({ t: "i", s: outboxFirstSeq, k: outbox });
      outbox = [];
    }
  }
  const pumpTimer = setInterval(pump, 4);

  let lastFrame = performance.now();
  view.app.ticker.add(frame);
  function frame() {
    const now = performance.now();
    const frameMs = now - lastFrame;
    lastFrame = now;

    fps += (1000 / Math.max(1, frameMs) - fps) * 0.05;
    pump();
    const tickMs = DT_MS * tickScale;

    const decay = Math.pow(0.5, frameMs / CORRECTION_HALF_LIFE_MS);
    offset.x *= decay;
    offset.y *= decay;

    const remote = sampleRemote(estServerNow(now) - interpDelay);
    const players = remote.players;
    // `at` = wall clock of this frame, for latency measurements across tabs
    drawnRemote = players[0] ? { ...players[0], at: Date.now() } : null;
    if (spectating) {
      // out of lives: nothing of ours to draw
    } else if (curLocal) {
      // Draw our own player slightly *ahead* of the last tick (extrapolate the
      // last tick's motion by the time since), never behind it: interpolating
      // between the last two ticks would show every input one tick late.
      const l = lerpPlayer(prevLocal, curLocal, 1 + Math.min(1, acc / tickMs));
      drawnLocal = { ...l, x: l.x + offset.x, y: l.y + offset.y, at: Date.now() };
      players.push(drawnLocal);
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

    if (phase !== "disconnected") ui.update({ phase, winner, countdown, autoStart });
    hud.setStatus(statusText());
  }


  function statusText() {
    switch (phase) {
      case "playing":
      case "countdown": {
        const base = `${spectating ? "Elendin · izliyorsun · " : ""}${roomCode} · ${rttMeasured ? Math.round(rtt) : "…"} ms`;
        if (!debug) return base;
        return (
          `${base} | FPS ${Math.round(fps)}` +
          ` | srvQ ${queueAvg.toFixed(1)}/${queueTarget}` +
          ` | pending ${pending.length}` +
          ` | interp ${Math.round(interpDelay)} ms` +
          ` | tick x${tickScale.toFixed(2)}`
        );
      }
      default:
        return "";
    }
  }

  let stopped = false;
  function stop() {
    if (stopped) return;
    stopped = true;
    leaving = true;
    clearInterval(pumpTimer);
    clearTimeout(pingTimer);
    view.app.ticker.remove(frame);
    window.removeEventListener("keydown", onKey);
    if (ws.readyState <= WebSocket.OPEN) ws.close();
  }

  return { stop };
}
