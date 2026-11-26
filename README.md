# Fight!!!

2D platform fighting game. Physics: planck.js · Rendering: pixi.js · Online: authoritative Node.js WebSocket server.

**Play → https://fight3.duckdns.org/**

---

## Features

- **2–4 player online** or **2 players on the same keyboard** (no server needed)
- Authoritative server + client-side prediction + interpolation
- Menu, lobby, countdown, end-of-match and rematch screens
- Sound effects (Web Audio, synthesised in code — no audio files)
- Touch controls (phone/tablet)
- Quick match (join any open room) or private room (invite link)

---

## Play

| Mode | How |
|------|-----|
| **Quick match** | `https://fight3.duckdns.org/` → Quick Match |
| **Private room** | Create Room → share the invite link |
| **Join** | Click the invite link or enter the room code |
| **Same keyboard** | "Same Keyboard" button in the menu (desktop only) |

Rooms hold 2–4 players; everyone fights everyone. Eliminated players spectate; the last one standing wins. A player who leaves mid-match counts as eliminated. After a match everyone can vote for a rematch.

---

## Controls

| | Red (online) | Blue (local) | Shared (online) |
|---|---|---|---|
| Move | ← → or A D | ← → | |
| Jump | ↑ or W | ↑ | |
| Drop down | ↓ or S | ↓ | |
| Shoot | Shift / Space / J | Shift | |

Phone: left side ◀ ▶, right side SHOOT / ▲ jump / ▼ drop (multi-touch).  
Sound: **M** key or the 🔊 button (browser remembers your preference).  
Quit / pause during a match: **Escape**.

---

## Run locally

```bash
npm install
npm start        # → http://localhost:8080
```

Requires Node.js 18+ (22 recommended).

### Simulate network lag (netcode testing)

```bash
# macOS / Linux
LAG_MS=150 JITTER_MS=20 npm start

# Windows PowerShell
$env:LAG_MS=150; $env:JITTER_MS=20; npm start
```

### Debug mode

Add `?debug` to the URL or press **F3** in-game: shows FPS, ping, server input queue (`srvQ`), interpolation delay and tick rate multiplier.  
Browser console: `__net.state` for network state, `__fx` to trigger effects manually.  
Low-end device: `?res=0.5` renders at half resolution.

### Tests

```bash
npm test
```

---

## Architecture

```
shared/sim.js        Game simulation: physics, rules. No DOM/PIXI, fixed timestep (120 Hz).
                     Runs unchanged in both the browser and Node.
shared/protocol.js   Snapshot encode/decode, message format (JSON).
server/index.js      HTTP (static files) + WebSocket + matchmaking + game loop.
server/room.js       One match: input queues, sim, snapshot broadcast every tick.
client/main.js       Entry point; menu, local/online routing.
client/online.js     Prediction + reconciliation (own player), interpolation (opponents).
client/local.js      Two players on one keyboard.
client/view.js       Pixi rendering + camera.
client/hud.js        Health bars, status line.
client/ui.js         Menu, lobby, countdown, end-of-match screens (DOM).
client/input.js      Keyboard → input bitmask.
client/touch.js      On-screen buttons (phone/tablet).
client/sfx.js        Sound synthesis (Web Audio).
client/feedback.js   Game events (shot, hit, death) → sound + visual feedback.
```

### Netcode

The client sends a numbered input to the server every tick (120 Hz, independent of frame rate) and applies it to a local one-player sim immediately (prediction). The server echoes the last processed sequence number (`ack`) in every snapshot; the client resets its sim to the server state at that tick and replays unacknowledged inputs on top (reconciliation). Small discrepancies are smoothed, large ones are snapped.

Opponents are drawn slightly in the past using measured snapshot jitter as the delay; if a snapshot is late the opponent is extrapolated for up to 50 ms. When the server input queue is too long the client slows its tick rate by a few percent to drain it (time dilation).

Measured latency (localhost, 60 Hz display): own character moves ~5 ms after a keypress; opponent sees it ~17–33 ms later (mostly one frame).

---

## Server setup

See [docs/DEPLOY.md](docs/DEPLOY.md) — single-command deployment to an Oracle Cloud Always Free VM, with automatic updates and HTTPS (DuckDNS + Caddy).
