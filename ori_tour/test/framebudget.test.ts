// The glasses frame budget (src/core/framebudget.ts): it lightens once, only
// after the frame rate has stayed low for LOW_FOR_MS, never on a short stall.

import assert from "node:assert/strict";
import { test } from "node:test";

import { FrameBudget, LOW_FOR_MS, LOW_FPS } from "../src/core/framebudget.ts";

/** Feed frames at `fps` for `ms`, from `t0`; returns [time after, how many times it said lighten]. */
function run(b: FrameBudget, t0: number, fps: number, ms: number): [number, number] {
  let t = t0;
  let said = 0;
  const step = 1000 / fps;
  while (t < t0 + ms) {
    t += step;
    if (b.tick(t)) said++;
  }
  return [t, said];
}

test("a steady 60 fps never lightens, and reads about 60", () => {
  const b = new FrameBudget();
  const [, said] = run(b, 0, 60, 10_000);
  assert.equal(said, 0);
  assert.ok(Math.abs(b.fps - 60) < 2, `${b.fps}`);
});

test("a sustained low frame rate lightens once, after LOW_FOR_MS", () => {
  const b = new FrameBudget();
  let [t] = run(b, 0, 60, 2000);
  let said = 0;
  let at = -1;
  const step = 1000 / (LOW_FPS - 15);
  const start = t;
  while (t < start + 10_000) {
    t += step;
    if (b.tick(t)) {
      said++;
      at = t - start;
    }
  }
  assert.equal(said, 1, "it should say lighten exactly once");
  assert.ok(at >= LOW_FOR_MS && at < LOW_FOR_MS + 1500, `lightened after ${at} ms`);
});

test("a short stall does not lighten", () => {
  const b = new FrameBudget();
  let [t, said] = run(b, 0, 60, 3000);
  [t, said] = run(b, t, 20, 1500);
  assert.equal(said, 0);
  [, said] = run(b, t, 60, 5000);
  assert.equal(said, 0);
});
