import { planck } from "./planck.js";
import { createSim, ALL_PLAYER_IDS, MAX_PLAYERS, TICK_RATE } from "../shared/sim.js";
import {
  SNAPSHOT_EVERY_TICKS,
  PHASE_WAITING,
  PHASE_LOBBY,
  PHASE_COUNTDOWN,
  PHASE_PLAYING,
  PHASE_ENDED,
  COUNTDOWN_SECONDS,
  cleanName,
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

const MIN_PLAYERS = 2;
// quick match: once two players are in, wait this long for more (or until
// the room is full), then start
const QUICK_LOBBY_SECONDS = 8;
// everyone else left after a match: show the result this long, then reopen
// the room (waiting) so new players can join
const ALONE_AFTER_MATCH_SECONDS = 5;

export class Room {
  // isPublic: quick-match room; it starts on its own (see QUICK_LOBBY_SECONDS).
  // Private rooms start when every player in the room pressed ready.
  constructor(code, isPublic) {
    this.code = code;
    this.isPublic = isPublic;
    this.countdown = 0; // ticks left in PHASE_COUNTDOWN
    this.autoStart = 0; // quick match: ticks left before the countdown starts
    this.aloneTicks = 0; // ticks spent alone on the result screen
    this.clients = new Map(); // playerId -> client
    this.sim = createSim(planck, { playerIds: [] });
    this.phase = PHASE_WAITING;
    this.epoch = 0;
    this.tick = 0; // monotonic, survives sim resets; drives client clocks
    this.events = []; // encoded sim events since the last snapshot
  }

  get isFull() {
    return this.clients.size >= MAX_PLAYERS;
  }

  get isEmpty() {
    return this.clients.size === 0;
  }

  // new players only between matches
  get canJoin() {
    return !this.isFull && (this.phase === PHASE_WAITING || this.phase === PHASE_LOBBY);
  }

  nextFreeId() {
    return ALL_PLAYER_IDS.find((pid) => !this.clients.has(pid));
  }

  // a fresh simulation with exactly the players in the room, at their spawns
  rebuildSim() {
    const ids = [...this.clients.keys()].sort((a, b) => a - b);
    this.sim = createSim(planck, { playerIds: ids });
    this.epoch += 1;
  }

  // waiting (alone) or lobby (enough players), depending on the roster
  settleRoster() {
    this.rebuildSim();
    if (this.clients.size < MIN_PLAYERS) {
      this.phase = PHASE_WAITING;
      this.autoStart = 0;
      for (const c of this.clients.values()) c.ready = false;
      return;
    }
    this.phase = PHASE_LOBBY;
    if (this.isPublic) {
      if (this.isFull) this.startCountdown();
      else if (!this.autoStart) this.autoStart = QUICK_LOBBY_SECONDS * TICK_RATE;
    } else {
      this.maybeStart();
    }
  }

  addClient(ws, name) {
    const id = this.nextFreeId();
    const client = {
      id,
      ws,
      name: cleanName(name, `Oyuncu ${id}`),
      ready: false,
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
    this.settleRoster();
    this.broadcastRoom();
    return client;
  }

  removeClient(id) {
    this.clients.delete(id);
    const tooFew = this.clients.size < MIN_PLAYERS;
    if (this.phase === PHASE_PLAYING && !tooFew) {
      // the match goes on without them (it may also have just been decided)
      this.pushEvents(this.sim.removePlayer(id));
      if (this.sim.winner) this.phase = PHASE_ENDED;
    } else if (this.phase === PHASE_PLAYING && tooFew) {
      // last opponent left: the remaining player wins
      this.pushEvents(this.sim.removePlayer(id));
      this.phase = this.sim.winner ? PHASE_ENDED : PHASE_WAITING;
      if (this.phase === PHASE_WAITING) this.settleRoster();
    } else if (this.phase === PHASE_COUNTDOWN && !tooFew) {
      this.sim.removePlayer(id);
    } else if (this.phase === PHASE_ENDED && !tooFew) {
      this.maybeStart(); // everyone left may already want a rematch
    } else {
      this.settleRoster();
    }
    this.broadcastRoom();
  }

  // players back at their spawns, frozen, while the countdown runs
  startCountdown() {
    this.rebuildSim();
    this.phase = PHASE_COUNTDOWN;
    this.countdown = COUNTDOWN_SECONDS * TICK_RATE;
    this.autoStart = 0;
    for (const c of this.clients.values()) {
      c.bits = 0;
      c.repeatTicks = 0;
      c.ready = false;
    }
  }

  // lobby (private room) or after a match (rematch): start when all agree
  maybeStart() {
    if (this.phase !== PHASE_LOBBY && this.phase !== PHASE_ENDED) return;
    if (this.clients.size < MIN_PLAYERS) return;
    if ([...this.clients.values()].every((c) => c.ready)) this.startCountdown();
  }

  // lobby: ready to start; after a match: wants a rematch
  onReady(client, value) {
    if (this.phase !== PHASE_LOBBY && this.phase !== PHASE_ENDED) return;
    client.ready = !!value;
    this.maybeStart();
    this.broadcastRoom();
  }

  pushEvents(events) {
    for (const e of events) {
      const enc = encodeEvent(e);
      if (enc) this.events.push(enc);
    }
  }

  broadcastRoom() {
    const msg = JSON.stringify({
      t: "room",
      code: this.code,
      quick: this.isPublic,
      phase: this.phase,
      max: MAX_PLAYERS,
      players: [...this.clients.values()].map((c) => ({ id: c.id, name: c.name, ready: c.ready })),
    });
    for (const c of this.clients.values()) {
      if (c.ws.readyState === c.ws.OPEN) c.ws.send(msg);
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
    if (this.phase === PHASE_ENDED && this.clients.size < MIN_PLAYERS) {
      this.aloneTicks += 1;
      if (this.aloneTicks >= ALONE_AFTER_MATCH_SECONDS * TICK_RATE) {
        this.aloneTicks = 0;
        this.settleRoster();
        this.broadcastRoom();
      }
    } else {
      this.aloneTicks = 0;
    }
    if (this.phase === PHASE_LOBBY && this.autoStart > 0) {
      this.autoStart -= 1;
      if (this.autoStart === 0) {
        this.startCountdown();
        this.broadcastRoom();
      }
    } else if (this.phase === PHASE_COUNTDOWN) {
      this.countdown -= 1;
      if (this.countdown <= 0) {
        this.phase = PHASE_PLAYING;
        this.broadcastRoom();
      }
    } else if (this.phase === PHASE_PLAYING) {
      const inputs = {};
      const seqs = {};
      for (const c of this.clients.values()) {
        inputs[c.id] = this.nextInput(c);
        seqs[c.id] = c.ack;
      }
      this.pushEvents(this.sim.step(inputs, seqs));
      if (this.sim.winner) {
        this.phase = PHASE_ENDED;
        this.broadcastRoom();
      }
    }
    if (this.tick % SNAPSHOT_EVERY_TICKS === 0) this.broadcastSnapshot();
  }

  broadcastSnapshot() {
    const players = [...this.clients.values()]
      .filter((c) => this.sim.players.has(c.id))
      .map((c) => encodePlayer(this.sim.getPlayerState(c.id), c.ack, c.queueAtTick, c.jitterBuffer));
    const msg = JSON.stringify({
      t: "snap",
      tick: this.tick,
      phase: this.phase,
      epoch: this.epoch,
      winner: this.sim.winner,
      cd: this.phase === PHASE_COUNTDOWN ? this.countdown : 0,
      as: this.phase === PHASE_LOBBY ? this.autoStart : 0, // quick match auto-start, ticks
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
