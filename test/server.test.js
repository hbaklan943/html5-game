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
    waitFor(pred, ms = 3000) {
      const hit = msgs.find(pred);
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

test("joining errors: unknown code, full room", async () => {
  const x = connect();
  await x.open;
  x.send({ t: "join", mode: "join", room: "NOPE1", name: "x" });
  assert.equal((await x.waitFor((m) => m.t === "error")).code, "not_found");
  x.ws.close();

  const a = connect(), b = connect(), c = connect();
  await Promise.all([a.open, b.open, c.open]);
  a.send({ t: "join", mode: "create", name: "a" });
  const { room } = await a.waitFor((m) => m.t === "welcome");
  b.send({ t: "join", mode: "join", room, name: "b" });
  await b.waitFor((m) => m.t === "welcome");
  c.send({ t: "join", mode: "join", room, name: "c" });
  assert.equal((await c.waitFor((m) => m.t === "error")).code, "full");
  [a, b, c].forEach((k) => k.ws.close());
});

test("quick match pairs two players and starts the countdown without ready", async () => {
  const a = connect(), b = connect();
  await Promise.all([a.open, b.open]);
  a.send({ t: "join", mode: "quick", name: "a" });
  const wa = await a.waitFor((m) => m.t === "welcome");
  b.send({ t: "join", mode: "quick", name: "b" });
  const wb = await b.waitFor((m) => m.t === "welcome");
  assert.equal(wa.room, wb.room);
  assert.notEqual(wa.id, wb.id);
  await a.waitFor((m) => m.t === "snap" && m.phase === "countdown");
  a.ws.close();
  b.ws.close();
});
