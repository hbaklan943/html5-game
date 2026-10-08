import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import WebSocket from "ws";

const PORT = 18000 + Math.floor(Math.random() * 1000);
let server;

before(async () => {
  server = spawn(process.execPath, ["server/index.js"], { env: { ...process.env, PORT: String(PORT) }, stdio: "pipe" });
  await new Promise((resolve) => server.stdout.on("data", (d) => String(d).includes("listening") && resolve()));
});
after(() => server.kill());

// a client that records messages and can wait for one matching a predicate
function connect() {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  const msgs = [];
  const waiters = [];
  ws.on("message", (d) => {
    const m = JSON.parse(d);
    msgs.push(m);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  const c = {
    ws,
    msgs,
    open: new Promise((r) => ws.on("open", r)),
    send: (m) => ws.send(JSON.stringify(m)),
    // from: only messages received after this index (default: all of them)
    waitFor(pred, ms = 3000, from = 0) {
      const hit = msgs.slice(from).find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        waiters.push({ pred, resolve });
        setTimeout(() => reject(new Error("timeout waiting for message")), ms);
      });
    },
  };
  return c;
}

test("create a room, join by code, ready up, countdown, play", async () => {
  const a = connect();
  await a.open;
  a.send({ t: "join", mode: "create", name: "Ali" });
  const welcome = await a.waitFor((m) => m.t === "welcome");
  const code = welcome.room;
  await a.waitFor((m) => m.t === "room" && m.phase === "waiting");

  const b = connect();
  await b.open;
  b.send({ t: "join", mode: "join", room: code.toLowerCase(), name: "Veli" });
  await b.waitFor((m) => m.t === "welcome" && m.room === code);
  const lobby = await a.waitFor((m) => m.t === "room" && m.phase === "lobby");
  assert.deepEqual(lobby.players.map((p) => p.name).sort(), ["Ali", "Veli"]);

  a.send({ t: "ready", v: true });
  await b.waitFor((m) => m.t === "room" && m.players.some((p) => p.name === "Ali" && p.ready));
  b.send({ t: "ready", v: true });
  const cd = await a.waitFor((m) => m.t === "snap" && m.phase === "countdown");
  assert.ok(cd.cd > 0);
  await a.waitFor((m) => m.t === "room" && m.phase === "playing", 5000);

  // the other player leaving sends the room back to waiting
  b.ws.close();
  await a.waitFor((m) => m.t === "room" && m.phase === "waiting" && m.players.length === 1);
  a.ws.close();
});

async function joinAll(clients, mode, room) {
  await Promise.all(clients.map((c) => c.open));
  const welcomes = [];
  for (const c of clients) {
    c.send({ t: "join", mode, room, name: `p${welcomes.length}` });
    welcomes.push(await c.waitFor((m) => m.t === "welcome"));
    if (mode === "create") {
      room = welcomes[0].room;
      mode = "join";
    }
  }
  return welcomes;
}

test("joining errors: unknown code, full room (4 players), match in progress", async () => {
  const x = connect();
  await x.open;
  x.send({ t: "join", mode: "join", room: "NOPE1", name: "x" });
  assert.equal((await x.waitFor((m) => m.t === "error")).code, "not_found");
  x.ws.close();

  const four = [connect(), connect(), connect(), connect()];
  const w = await joinAll(four, "create");
  assert.deepEqual(w.map((m) => m.id).sort(), [1, 2, 3, 4]);
  const fifth = connect();
  await fifth.open;
  fifth.send({ t: "join", mode: "join", room: w[0].room, name: "e" });
  assert.equal((await fifth.waitFor((m) => m.t === "error")).code, "full");

  // a match in progress does not take new players
  const two = [connect(), connect()];
  const w2 = await joinAll(two, "create");
  two.forEach((c) => c.send({ t: "ready", v: true }));
  await two[0].waitFor((m) => m.t === "snap" && m.phase === "countdown");
  const late = connect();
  await late.open;
  late.send({ t: "join", mode: "join", room: w2[0].room, name: "late" });
  assert.equal((await late.waitFor((m) => m.t === "error")).code, "in_progress");
  [...four, fifth, ...two, late].forEach((k) => k.ws.close());
});

test("private room with 3 players starts when all are ready", async () => {
  const three = [connect(), connect(), connect()];
  await joinAll(three, "create");
  const lobby = await three[0].waitFor((m) => m.t === "room" && m.players.length === 3 && m.phase === "lobby");
  assert.equal(lobby.max, 4);
  three[0].send({ t: "ready", v: true });
  three[1].send({ t: "ready", v: true });
  await three[2].waitFor((m) => m.t === "room" && m.players.filter((p) => p.ready).length === 2);
  assert.ok(!three[0].msgs.some((m) => m.t === "snap" && m.phase === "countdown"), "not before everyone is ready");
  three[2].send({ t: "ready", v: true });
  const cd = await three[0].waitFor((m) => m.t === "snap" && m.phase === "countdown");
  assert.equal(cd.players.length, 3);
  three.forEach((c) => c.ws.close());
});

test("leaving mid-match: the match goes on for the others", async () => {
  const three = [connect(), connect(), connect()];
  await joinAll(three, "create");
  three.forEach((c) => c.send({ t: "ready", v: true }));
  await three[0].waitFor((m) => m.t === "room" && m.phase === "playing", 6000);
  let from = three[0].msgs.length;
  three[2].ws.close();
  const after = await three[0].waitFor((m) => m.t === "room" && m.players.length === 2, 3000, from);
  assert.equal(after.phase, "playing");
  // the last opponent leaving ends it: the remaining player wins
  from = three[0].msgs.length;
  three[1].ws.close();
  const end = await three[0].waitFor((m) => m.t === "snap" && m.phase === "ended", 3000, from);
  assert.equal(end.winner, (await three[0].waitFor((m) => m.t === "welcome")).id);
  // alone on the result screen: the room reopens for new players after a while
  await three[0].waitFor((m) => m.t === "room" && m.phase === "waiting", 7000, three[0].msgs.length);
  three[0].ws.close();
});

test("quick match: waits a few seconds for more players, starts at once when full", async () => {
  const a = connect(), b = connect();
  await joinAll([a, b], "quick");
  const lobby = await a.waitFor((m) => m.t === "snap" && m.phase === "lobby" && m.as > 0);
  assert.ok(lobby.as > 0);
  const c = connect(), d = connect();
  const w = await joinAll([c, d], "quick");
  assert.equal(new Set([...w.map((m) => m.room)]).size, 1);
  // four players: no more waiting
  await a.waitFor((m) => m.t === "snap" && m.phase === "countdown", 1500);
  [a, b, c, d].forEach((k) => k.ws.close());
});
