import { test } from "node:test";
import assert from "node:assert/strict";
import { planck } from "../server/planck.js";
import {
  createSim,
  CONFIG,
  TICK_RATE,
  IN_LEFT,
  IN_RIGHT,
  IN_UP,
  IN_DOWN,
  IN_SHOOT,
} from "../shared/sim.js";

// tests are written in 60 Hz frames; convert so they hold at any tick rate
const f = (frames60) => Math.max(1, Math.round((frames60 * TICK_RATE) / 60));

function run(sim, frames60, inputs = {}) {
  for (let i = 0; i < f(frames60); i++) sim.step(inputs);
}

test("players land on platforms and become grounded", () => {
  const sim = createSim(planck);
  run(sim, 120);
  for (const id of [1, 2]) {
    const s = sim.getPlayerState(id);
    assert.ok(s.onGround, `player ${id} grounded`);
    assert.ok(Math.abs(s.y - 11.5) < 0.05, `player ${id} rests on top, y=${s.y}`);
    assert.equal(s.stamina, CONFIG.maxStamina);
  }
});

test("double jump only, stamina resets on landing (also after walking off an edge)", () => {
  const sim = createSim(planck, { playerIds: [1] });
  run(sim, 120);
  sim.step({ 1: IN_UP });
  assert.equal(sim.getPlayerState(1).stamina, 1);
  run(sim, 5);
  sim.step({ 1: IN_UP });
  assert.equal(sim.getPlayerState(1).stamina, 0);
  run(sim, 3);
  const before = sim.getPlayerState(1).vy;
  sim.step({ 1: IN_UP }); // third jump must be ignored
  assert.ok(sim.getPlayerState(1).vy < before);
  run(sim, 200);
  assert.equal(sim.getPlayerState(1).stamina, CONFIG.maxStamina);

  // Regression for the original onGround bug: walk off platform 2's right
  // edge, spend a jump in the air, land on platform 3 -> stamina is refilled.
  const sim2 = createSim(planck, { playerIds: [2] });
  run(sim2, 120);
  let left = false;
  for (let i = 0; i < f(60) && !left; i++) {
    sim2.step({ 2: IN_RIGHT });
    left = !sim2.getPlayerState(2).onGround;
  }
  assert.ok(left, "walked off the edge");
  assert.equal(sim2.getPlayerState(2).stamina, CONFIG.maxStamina);
  run(sim2, 5);
  sim2.step({ 2: IN_UP });
  assert.equal(sim2.getPlayerState(2).stamina, CONFIG.maxStamina - 1);
  run(sim2, 120);
  const s = sim2.getPlayerState(2);
  assert.ok(s.onGround && Math.abs(s.y - 7.5) < 0.05, `landed on platform 3, y=${s.y}`);
  assert.equal(s.stamina, CONFIG.maxStamina);
});

test("holding jump does not auto-repeat", () => {
  const sim = createSim(planck, { playerIds: [1] });
  run(sim, 120);
  run(sim, 200, { 1: IN_UP });
  // one jump, landed, still holding -> no new jump
  assert.ok(sim.getPlayerState(1).onGround);
});

test("down drops through a one-way platform", () => {
  const sim = createSim(planck, { playerIds: [2] });
  run(sim, 120);
  run(sim, 30, { 2: IN_DOWN });
  assert.ok(sim.getPlayerState(2).y < 11, "fell through");
});

test("a short tap on down is enough to drop through the platform", () => {
  const sim = createSim(planck, { playerIds: [2] });
  run(sim, 120);
  run(sim, 2, { 2: IN_DOWN }); // ~33 ms tap
  run(sim, 120);
  const s = sim.getPlayerState(2);
  assert.ok(s.y < 10, `fell through, y=${s.y}`);
  assert.equal(s.dropPlatform, -1, "drop state cleared after passing the platform");
});

test("after dropping through, the player lands on the next platform below", () => {
  // player 1 spawns above platform 1 (x 22.5) at x=19, which overlaps platform 3 (x 10..20)
  const sim = createSim(planck, { playerIds: [1] });
  run(sim, 120);
  sim.step({ 1: IN_DOWN });
  run(sim, 120);
  const s = sim.getPlayerState(1);
  assert.ok(s.onGround && Math.abs(s.y - 7.5) < 0.05, `on platform 3, y=${s.y}`);
});

test("jumping up through a platform from below lands on top", () => {
  const sim = createSim(planck, { playerIds: [1] });
  run(sim, 120);
  // move player under platform 3 (x 10..20, top 7) by dropping through to death? simpler:
  sim.setPlayerState({ ...sim.getPlayerState(1), x: 15, y: 4, vx: 0, vy: 0, stamina: 2 });
  sim.step({ 1: IN_UP });
  run(sim, 120);
  const s = sim.getPlayerState(1);
  assert.ok(Math.abs(s.y - 7.5) < 0.05, `on top of platform 3, y=${s.y}`);
});

test("bullets knock back the other player but never the shooter", () => {
  const sim = createSim(planck);
  run(sim, 120);
  // put players on the same platform facing each other
  sim.setPlayerState({ ...sim.getPlayerState(2), x: 19, y: 11.5, vx: 0, vy: 0, dir: true });
  sim.setPlayerState({ ...sim.getPlayerState(1), x: 23, y: 11.5, vx: 0, vy: 0 });
  sim.step({ 2: IN_SHOOT });
  assert.equal(sim.bullets.length, 1);
  let hit = false;
  for (let i = 0; i < f(30) && !hit; i++) {
    hit = sim.step({}).some((e) => e.type === "hit" && e.target === 1);
  }
  assert.ok(hit);
  assert.equal(sim.bullets.length, 0);
  assert.ok(sim.getPlayerState(1).vx > 10);
});

test("shoot is edge triggered with a cooldown", () => {
  const sim = createSim(planck, { playerIds: [1] });
  run(sim, 120);
  run(sim, 60, { 1: IN_SHOOT });
  assert.equal(sim.bullets.length, 1);
  sim.step({});
  sim.step({ 1: IN_SHOOT });
  assert.equal(sim.bullets.length, 2);
  sim.step({});
  sim.step({ 1: IN_SHOOT }); // within cooldown
  assert.equal(sim.bullets.length, 2);
});

test("falling off the map costs health and ends the match", () => {
  const sim = createSim(planck);
  run(sim, 120);
  let deaths = 0;
  for (let i = 0; i < f(2000) && !sim.winner; i++) {
    deaths += sim.step({ 1: IN_DOWN }).filter((e) => e.type === "death").length;
  }
  assert.equal(deaths, CONFIG.maxHealth);
  assert.equal(sim.winner, 2);
  sim.reset();
  assert.equal(sim.winner, 0);
  assert.equal(sim.getPlayerState(1).health, CONFIG.maxHealth);
});

test("simulation is deterministic and state round-trips (needed for reconciliation)", () => {
  const script = (i) =>
    (i % 50 < 25 ? IN_RIGHT : IN_LEFT) | (i % 37 === 0 ? IN_UP : 0) | (i % 23 === 0 ? IN_SHOOT : 0);
  const a = createSim(planck, { playerIds: [1] });
  const b = createSim(planck, { playerIds: [1] });
  for (let i = 0; i < 300; i++) a.step({ 1: script(i) });
  for (let i = 0; i < 150; i++) b.step({ 1: script(i) });
  // copy b's state into a fresh sim and continue there
  const c = createSim(planck, { playerIds: [1] });
  c.setPlayerState(b.getPlayerState(1));
  for (let i = 150; i < 300; i++) c.step({ 1: script(i) });
  assert.deepEqual(c.getPlayerState(1), a.getPlayerState(1));
});

test("prediction sim (1 player) matches server sim (2 players) for that player", () => {
  const script = (i) => (i % 40 < 20 ? IN_RIGHT : IN_LEFT) | (i % 31 === 0 ? IN_UP : 0);
  const server = createSim(planck);
  const client = createSim(planck, { playerIds: [1] });
  for (let i = 0; i < 400; i++) {
    server.step({ 1: script(i), 2: i % 17 === 0 ? IN_UP : 0 });
    client.step({ 1: script(i) });
  }
  assert.deepEqual(client.getPlayerState(1), server.getPlayerState(1));
});

test("events for effects: jump, double jump, land, death with positions", () => {
  const sim = createSim(planck, { playerIds: [1] });
  const all = [];
  const step = (inp) => all.push(...sim.step(inp));
  for (let i = 0; i < f(120); i++) step({});
  assert.ok(all.some((e) => e.type === "land" && e.id === 1 && e.speed > 1), "landed after spawn");
  all.length = 0;
  step({ 1: IN_UP });
  for (let i = 0; i < f(10); i++) step({});
  step({ 1: IN_UP });
  for (let i = 0; i < f(120); i++) step({});
  const jumps = all.filter((e) => e.type === "jump");
  assert.deepEqual(jumps.map((j) => j.double), [false, true]);
  assert.equal(all.filter((e) => e.type === "land").length, 1);
  all.length = 0;
  for (let i = 0; i < f(300) && !all.some((e) => e.type === "death"); i++) step({ 1: IN_DOWN });
  const death = all.find((e) => e.type === "death");
  assert.ok(death && Number.isFinite(death.x) && death.y < 0.5);
});

test("protocol: events survive encode/decode", async () => {
  const { encodeEvent, decodeEvent } = await import("../shared/protocol.js");
  const events = [
    { type: "shot", owner: 1, x: 1.234, y: 2, vx: 15 },
    { type: "hit", target: 2, owner: 1, seq: 7, x: 3, y: 4, dir: -1 },
    { type: "jump", id: 1, x: 5, y: 6, double: true },
    { type: "land", id: 2, x: 7, y: 8, speed: 9.876 },
    { type: "death", target: 1, x: 9, y: -0.5 },
    { type: "win", winner: 2 },
  ];
  for (const e of events) {
    const back = decodeEvent(JSON.parse(JSON.stringify(encodeEvent(e))));
    for (const [k, v] of Object.entries(e)) assert.ok(Math.abs((back[k] - v) || 0) < 0.01 || back[k] === v, `${e.type}.${k}`);
  }
});

test("4 players: eliminated players drop out, last one standing wins", async () => {
  const { ALL_PLAYER_IDS } = await import("../shared/sim.js");
  const sim = createSim(planck, { playerIds: ALL_PLAYER_IDS });
  run(sim, 120);
  for (const id of ALL_PLAYER_IDS) assert.ok(sim.getPlayerState(id).onGround, `player ${id} landed on a platform`);
  // players 1, 2 and 3 keep dropping through the floor; 4 stands still
  const order = [];
  for (let i = 0; i < f(4000) && !sim.winner; i++) {
    for (const e of sim.step({ 1: IN_DOWN, 2: IN_DOWN, 3: IN_DOWN })) {
      if (e.type === "death" && sim.getPlayerState(e.target).eliminated) order.push(e.target);
    }
  }
  assert.equal(sim.winner, 4);
  assert.equal(order.length, 3);
  assert.equal(sim.getPlayerState(4).eliminated, false);
  // an eliminated player is out of the world: bullets pass through
  sim.reset();
  assert.ok(ALL_PLAYER_IDS.every((id) => !sim.getPlayerState(id).eliminated));
});

test("bullets ignore eliminated players", () => {
  const sim = createSim(planck, { playerIds: [1, 2, 3] });
  run(sim, 120);
  sim.setPlayerState({ ...sim.getPlayerState(2), x: 19, y: 11.5, vx: 0, vy: 0, dir: true });
  sim.setPlayerState({ ...sim.getPlayerState(1), x: 23, y: 11.5, vx: 0, vy: 0, health: 0, eliminated: true });
  sim.setPlayerState({ ...sim.getPlayerState(3), x: 15, y: 7.5, vx: 0, vy: 0 }); // out of the line of fire
  sim.step({ 2: IN_SHOOT });
  let hits = 0;
  for (let i = 0; i < f(60); i++) hits += sim.step({}).filter((e) => e.type === "hit").length;
  assert.equal(hits, 0);
});

test("a player leaving mid-match can decide the winner", () => {
  const sim = createSim(planck, { playerIds: [1, 2, 3] });
  run(sim, 60);
  assert.deepEqual(sim.removePlayer(3), []); // two left: match goes on
  assert.equal(sim.winner, 0);
  const ev = sim.removePlayer(1);
  assert.equal(sim.winner, 2);
  assert.ok(ev.some((e) => e.type === "win" && e.winner === 2));
});
