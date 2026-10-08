import { planck } from "./planck.js";
import { createSim, PLAYER_IDS } from "../shared/sim.js";
import {
  SNAPSHOT_EVERY_TICKS,
  PHASE_WAITING,
  PHASE_PLAYING,
  PHASE_ENDED,
  encodePlayer,
  encodeBullet,
  encodeEvent,
} from "../shared/protocol.js";

// Input queue (in ticks). The server consumes exactly one input per player
// per tick. The queue must hold a few inputs so uneven packet arrival does
// not leave it empty, but every queued input is added latency for the
// opponent. So the server only *measures*: it reports the queue length at the
// start of the tick (1 = the input for this tick arrived just in time, no
// extra wait) and a target (jitterBuffer) in each snapshot, and the client speeds up / slows
// down its tick rate by a few percent to keep the queue at the target
// (client/online.js, "time dilation"). The target grows when the queue runs
// dry and shrinks back after a quiet period.
// If the queue does run dry the last input is repeated for a few ticks, then
// released (so a frozen tab does not keep running).
const MIN_JITTER_BUFFER = 1;
const MAX_JITTER_BUFFER = 6;
const JITTER_GROW_COOLDOWN_TICKS = 30;
const JITTER_SHRINK_AFTER_TICKS = 300;
const MAX_EXCESS_QUEUE = 12; // hard cap above target (e.g. a tab resuming after a stall)
const MAX_REPEAT_TICKS = 6;

export class Room {
  constructor(code, isPublic) {
    this.code = code;
    this.isPublic = isPublic;
    this.sim = createSim(planck);
    this.clients = new Map(); // playerId -> client
    this.phase = PHASE_WAITING;
    this.epoch = 0;
    this.tick = 0; // monotonic, survives sim resets; drives client clocks
    this.events = []; // encoded sim events since the last snapshot
  }

  get isFull() {
    return this.clients.size >= PLAYER_IDS.length;
  }

  get isEmpty() {
    return this.clients.size === 0;
  }

  addClient(ws) {
    const id = PLAYER_IDS.find((pid) => !this.clients.has(pid));
    const client = {
      id,
      ws,
      queue: [],
      lastSeqReceived: 0,
      ack: 0,
      bits: 0,
      repeatTicks: 0,
      jitterBuffer: MIN_JITTER_BUFFER,
      queueAtTick: 0,
      ticksSinceStarve: 0,
    };
    this.clients.set(id, client);
    if (this.isFull) this.restart();
    return client;
  }

  removeClient(id) {
    this.clients.delete(id);
    this.phase = PHASE_WAITING;
    this.sim.reset();
    this.epoch += 1;
  }

  restart() {
    this.sim.reset();
    this.epoch += 1;
    this.phase = PHASE_PLAYING;
    for (const c of this.clients.values()) {
      c.bits = 0;
      c.repeatTicks = 0;
    }
  }

  onInput(client, seq, bits) {
    if (seq <= client.lastSeqReceived) return;
    client.lastSeqReceived = seq;
    client.queue.push({ seq, bits });
    if (client.queue.length > client.jitterBuffer + MAX_EXCESS_QUEUE) {
      if (process.env.NET_DEBUG) console.log(`[room ${this.code}] p${client.id} queue overflow ${client.queue.length}`);
      client.queue.splice(0, client.queue.length - client.jitterBuffer);
    }
  }

  onRematch() {
    if (this.phase === PHASE_ENDED && this.isFull) this.restart();
  }

  nextInput(client) {
    client.ticksSinceStarve += 1;
    if (client.ticksSinceStarve > JITTER_SHRINK_AFTER_TICKS && client.jitterBuffer > MIN_JITTER_BUFFER) {
      client.jitterBuffer -= 1;
      client.ticksSinceStarve = 0;
    }
    client.queueAtTick = client.queue.length;
    if (client.queue.length > 0) {
      const { seq, bits } = client.queue.shift();
      client.ack = seq;
      client.bits = bits;
      client.repeatTicks = 0;
      return bits;
    }
    // starved: ask for a bigger buffer, repeat the last input briefly
    if (client.ticksSinceStarve > JITTER_GROW_COOLDOWN_TICKS && client.jitterBuffer < MAX_JITTER_BUFFER) {
      client.jitterBuffer += 1;
      if (process.env.NET_DEBUG) {
        console.log(`[room ${this.code}] p${client.id} starved at tick ${this.tick}, buffer -> ${client.jitterBuffer}`);
      }
    }
    client.ticksSinceStarve = 0;
    client.repeatTicks += 1;
    if (client.repeatTicks > MAX_REPEAT_TICKS) client.bits = 0;
    return client.bits;
  }

  update() {
    this.tick += 1;
    if (this.phase === PHASE_PLAYING) {
      const inputs = {};
      const seqs = {};
      for (const c of this.clients.values()) {
        inputs[c.id] = this.nextInput(c);
        seqs[c.id] = c.ack;
      }
      for (const e of this.sim.step(inputs, seqs)) {
        const enc = encodeEvent(e);
        if (enc) this.events.push(enc);
      }
      if (this.sim.winner) this.phase = PHASE_ENDED;
    }
    if (this.tick % SNAPSHOT_EVERY_TICKS === 0) this.broadcastSnapshot();
  }

  broadcastSnapshot() {
    const players = PLAYER_IDS.filter((id) => this.clients.has(id)).map((id) =>
    {
      const c = this.clients.get(id);
      return encodePlayer(this.sim.getPlayerState(id), c.ack, c.queueAtTick, c.jitterBuffer);
    });
    const msg = JSON.stringify({
      t: "snap",
      tick: this.tick,
      phase: this.phase,
      epoch: this.epoch,
      winner: this.sim.winner,
      players,
      bullets: this.sim.bullets.map(encodeBullet),
      ev: this.events,
    });
    this.events = [];
    for (const c of this.clients.values()) {
      if (c.ws.readyState === c.ws.OPEN) c.ws.send(msg);
    }
  }
}
