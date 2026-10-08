import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { WebSocketServer } from "ws";
import { Room } from "./room.js";
import { DT_MS } from "../shared/sim.js";
import { MAX_INPUT_BITS, MAX_INPUTS_PER_MESSAGE, cleanRoomCode } from "../shared/protocol.js";

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || "0.0.0.0";
// Testing aid: LAG_MS=120 adds ~120 ms round trip (half each way) and
// JITTER_MS=20 adds random extra delay, to feel the netcode on localhost.
const LAG_MS = Number(process.env.LAG_MS) || 0;
const JITTER_MS = Number(process.env.JITTER_MS) || 0;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---------------------------------------------------------------- static files
// Only these paths are public; server code, node_modules, .git stay private.
const PUBLIC = ["index.html", "style.css", "assets/", "client/", "shared/", "dev_dependencies/"];
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
};

const server = http.createServer(async (req, res) => {
  let rel;
  try {
    rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "");
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (rel === "") rel = "index.html";
  if (rel === "healthz") {
    res.writeHead(200, { "content-type": "text/plain" }).end("ok");
    return;
  }
  const file = path.resolve(ROOT, rel);
  const inRoot = file.startsWith(ROOT + path.sep);
  const allowed = PUBLIC.some((p) => (p.endsWith("/") ? rel.startsWith(p) : rel === p));
  const type = TYPES[path.extname(file)];
  if (!inRoot || !allowed || !type || rel.includes("..")) {
    res.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": type, "cache-control": "no-cache" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});

// ---------------------------------------------------------------- rooms
const rooms = new Map(); // code -> Room

function randomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = Array.from({ length: 5 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
  } while (rooms.has(code));
  return code;
}

// -> { room } or { error }
function findRoom(mode, requested) {
  if (mode === "create") {
    const room = new Room(randomCode(), false);
    rooms.set(room.code, room);
    return { room };
  }
  if (mode === "join") {
    const code = cleanRoomCode(requested);
    if (!code) return { error: "bad_code" };
    const room = rooms.get(code);
    if (!room) return { error: "not_found" };
    if (room.isFull) return { error: "full" };
    if (!room.canJoin) return { error: "in_progress" };
    return { room };
  }
  // quick match
  for (const room of rooms.values()) {
    if (room.isPublic && room.canJoin) return { room };
  }
  const room = new Room(randomCode(), true);
  rooms.set(room.code, room);
  return { room };
}

// ---------------------------------------------------------------- websocket
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 1024 });

// Delayed delivery that keeps message order even with jitter.
function delayed(fn) {
  if (!LAG_MS && !JITTER_MS) return fn;
  let lastAt = 0;
  return (...args) => {
    const at = Math.max(lastAt, Date.now() + LAG_MS / 2 + Math.random() * JITTER_MS);
    lastAt = at;
    setTimeout(() => fn(...args), at - Date.now());
  };
}

wss.on("connection", (ws) => {
  if (LAG_MS || JITTER_MS) {
    const rawSend = ws.send.bind(ws);
    ws.send = delayed((data) => ws.readyState === ws.OPEN && rawSend(data));
  }
  let room = null;
  let client = null;
  ws.isAlive = true;
  ws.on("pong", () => (ws.isAlive = true));

  ws.on("message", delayed((data) => {
    if (ws.readyState !== ws.OPEN) return; // delayed message after close
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;

    if (msg.t === "i" && client) {
      const first = msg.s;
      const list = msg.k;
      if (!Number.isInteger(first) || !Array.isArray(list) || list.length > MAX_INPUTS_PER_MESSAGE) return;
      list.forEach((bits, i) => {
        if (Number.isInteger(bits) && bits >= 0 && bits <= MAX_INPUT_BITS) {
          room.onInput(client, first + i, bits);
        }
      });
    } else if (msg.t === "ping") {
      ws.send(JSON.stringify({ t: "pong", c: msg.c }));
    } else if (msg.t === "join" && !client) {
      const found = findRoom(msg.mode, msg.room);
      if (found.error) {
        ws.send(JSON.stringify({ t: "error", code: found.error }));
        return;
      }
      room = found.room;
      // welcome first, so the client knows its id before the room roster
      const id = room.nextFreeId();
      ws.send(JSON.stringify({ t: "welcome", id, room: room.code }));
      client = room.addClient(ws, msg.name);
      console.log(`[room ${room.code}] ${client.name} joined as ${client.id} (${room.clients.size})`);
    } else if (msg.t === "ready" && client) {
      room.onReady(client, msg.v);
    }
  }));

  ws.on("close", () => {
    if (!room || !client) return;
    room.removeClient(client.id);
    console.log(`[room ${room.code}] player ${client.id} left (${room.clients.size})`);
    if (room.isEmpty) rooms.delete(room.code);
  });
});

// drop connections that stopped answering (e.g. laptop lid closed)
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 10000);

// ---------------------------------------------------------------- fixed-step loop
// setInterval drifts and is coarse; accumulate real elapsed time instead and
// run as many 60 Hz ticks as are due.
//
// Timer precision: setTimeout(1) really sleeps ~1 ms on Linux but ~15.6 ms on
// Windows, which would make ticks (and snapshots) late by up to a whole tick.
// So we measure how long a "1 ms" sleep actually takes and only sleep when
// the next tick is further away than that; the rest is a setImmediate spin.
// Linux: practically no spinning. Windows dev machine: spins part of a core.
let last = performance.now();
let acc = 0;
let maxSleep = 2; // decaying max of observed setTimeout(1) durations, ms
let sleepStart = 0;
function loop() {
  const now = performance.now();
  if (sleepStart) {
    maxSleep = Math.max(now - sleepStart, maxSleep * 0.999);
    sleepStart = 0;
  }
  acc += now - last;
  last = now;
  if (acc > 250) acc = 250; // after a long stall, do not try to catch up forever
  while (acc >= DT_MS) {
    for (const room of rooms.values()) room.update();
    acc -= DT_MS;
  }
  if (DT_MS - acc > maxSleep + 0.5) {
    sleepStart = performance.now();
    setTimeout(loop, 1);
  } else {
    setImmediate(loop);
  }
}
loop();

server.listen(PORT, HOST, () => {
  // 0.0.0.0 means "all interfaces"; it is not an address a browser can open
  const shown = HOST === "0.0.0.0" || HOST === "::" ? "localhost" : HOST;
  console.log(`listening on port ${PORT} -> open http://${shown}:${PORT}`);
  if (LAG_MS || JITTER_MS) console.log(`simulated lag: ${LAG_MS} ms rtt, ${JITTER_MS} ms jitter`);
});
