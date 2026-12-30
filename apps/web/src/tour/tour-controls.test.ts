import assert from "node:assert/strict";
import test from "node:test";
import { readNavigationInput, slideMove, speedScaleFromWheel } from "./tour-controls.ts";

test("WASD moves, side arrows turn and Q/E change height", () => {
  const read = (...codes: string[]) => readNavigationInput(new Set(codes));
  assert.equal(read("KeyW").forward, 1);
  assert.equal(read("ArrowDown").forward, -1);
  assert.equal(read("KeyD").strafe, 1);
  assert.equal(read("ArrowRight").turn, 1);
  assert.equal(read("ArrowRight").strafe, 0);
  assert.equal(read("KeyQ").rise, 1);
  assert.equal(read("KeyE").rise, -1);
  assert.equal(read("KeyW", "KeyS").forward, 0);
});

test("speed modifiers match D5: Shift 4x, Shift+Space 2x, Space slower", () => {
  const mult = (...codes: string[]) => readNavigationInput(new Set(codes)).speedMult;
  assert.equal(mult(), 1);
  assert.equal(mult("ShiftLeft"), 4);
  assert.equal(mult("ShiftRight", "Space"), 2);
  assert.ok(mult("Space") < 1);
});

test("speed wheel is bounded and goes up when scrolling forward", () => {
  assert.ok(speedScaleFromWheel(1, -100) > 1);
  assert.ok(speedScaleFromWheel(1, 100) < 1);
  let s = 1;
  for (let i = 0; i < 50; i++) s = speedScaleFromWheel(s, -120);
  assert.equal(s, 4);
});

test("slides along a diagonal wall instead of stopping", () => {
  const wall = (x: number, z: number) => x + z > 1;
  const r = slideMove(0, 0, 4, 0, wall);
  assert.equal(wall(r.x, r.z), false);
  assert.ok(Math.hypot(r.x, r.z) > 1.5);
  assert.ok(r.z < -0.5);
});

test("does not tunnel through thin walls, even in one long step", () => {
  const thin = (x: number) => x > 5 && x < 5.4;
  assert.ok(slideMove(0, 0, 20, 0, thin).x <= 5);
});

test("can walk out after starting inside a building", () => {
  const box = (x: number, z: number) => Math.abs(x) < 2 && Math.abs(z) < 2;
  assert.equal(slideMove(0, 0, 0.5, 0, box).x, 0.5);
});
