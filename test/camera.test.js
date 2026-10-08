import { test } from "node:test";
import assert from "node:assert/strict";
import { cameraTarget, viewHalfSize } from "../client/view.js";

// deterministic pseudo random numbers
let seed = 1;
const rand = (min, max) => {
  seed = (seed * 16807) % 2147483647;
  return min + ((seed - 1) / 2147483646) * (max - min);
};

test("both players are always on screen, wherever they are in the arena", () => {
  for (let i = 0; i < 5000; i++) {
    const players = [
      { x: rand(-1, 31), y: rand(1, 19) },
      { x: rand(-1, 31), y: rand(1, 19) },
    ];
    const cam = cameraTarget(players);
    const half = viewHalfSize(cam.zoom);
    for (const p of players) {
      // the character sprite is 1 m wide: keep its whole body visible
      assert.ok(Math.abs(p.x - cam.x) + 0.5 <= half.w, `x off screen: ${JSON.stringify({ p, cam })}`);
      assert.ok(Math.abs(p.y - cam.y) + 0.5 <= half.h, `y off screen: ${JSON.stringify({ p, cam })}`);
    }
  }
});

test("zoom stays in range and is never negative, even when a player flies far away", () => {
  for (const far of [-200, -40, 60, 500]) {
    const cam = cameraTarget([{ x: 15, y: 11 }, { x: far, y: -50 }]);
    assert.ok(cam.zoom >= 0.85 && cam.zoom <= 1.6, `zoom ${cam.zoom}`);
    assert.ok(cam.x > -5 && cam.x < 35 && cam.y > 0 && cam.y < 21, `center ${cam.x},${cam.y}`);
  }
});

test("closer players -> camera zooms in", () => {
  const close = cameraTarget([{ x: 14, y: 11 }, { x: 16, y: 11 }]);
  const far = cameraTarget([{ x: 3, y: 11 }, { x: 27, y: 11 }]);
  assert.ok(close.zoom > far.zoom);
  assert.equal(close.zoom, 1.6);
});
