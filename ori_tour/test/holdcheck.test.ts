// A placed figure's first 20 seconds, judged the way the pilot counts it.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { FigureView } from "../src/core/anchoring.ts";
import { HOLD_WINDOW_MS, HoldCheck } from "../src/core/holdcheck.ts";
import { PilotLog, type PilotEvent } from "../src/core/pilot.ts";
import { acceptEvent } from "../src/core/collect.ts";
import type { Storage } from "../src/core/ports.ts";

const fig = (o: Partial<FigureView> = {}): FigureView => ({
  id: "woolly-mammoth",
  name: "mammoth",
  model: "woolly-mammoth",
  scale: 1,
  pose: { position: { x: 0, y: 0, z: -3 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
  visible: true,
  hold: "anchored",
  distanceM: 3,
  turnDeg: 0,
  aroundDeg: 0,
  correctionM: 0,
  anchorId: "a1",
  unlocatedMs: 0,
  ...o,
});

/** 30 fps for `ms`, with a frame function deciding each frame's state. */
function run(
  h: HoldCheck,
  ms: number,
  at: (t: number) => { q?: "normal" | "limited" | "lost"; f?: Partial<FigureView> },
) {
  const out = [];
  for (let t = 0; t <= ms; t += 33) {
    const s = at(t);
    out.push(...h.frame(t, s.q ?? "normal", [fig(s.f)]));
  }
  return out;
}

test("a figure that stays put is 'held', once, after 20 seconds", () => {
  const h = new HoldCheck();
  const v = run(h, 40_000, (t) => ({ f: { correctionM: t > 5000 ? 0.05 : 0 } }));
  assert.deepEqual(v, [{ figure: "woolly-mammoth", result: "held", correctionM: 0.05 }]);
});

test("no verdict before the window is up", () => {
  assert.deepEqual(
    run(new HoldCheck(), HOLD_WINDOW_MS - 100, () => ({})),
    [],
  );
});

test("a platform shift past 30 cm is 'moved'", () => {
  const v = run(new HoldCheck(), 21_000, (t) => ({ f: { correctionM: t > 9000 ? 0.6 : 0 } }));
  assert.equal(v[0]?.result, "moved");
  assert.equal(v[0]?.correctionM, 0.6);
});

test("tracking dropping out for more than a second is 'lost'; a blink is not", () => {
  const lost = run(new HoldCheck(), 21_000, (t) => ({ q: t > 8000 && t < 10_000 ? "limited" : "normal" }));
  assert.equal(lost[0]?.result, "lost");
  const blink = run(new HoldCheck(), 21_000, (t) => ({ q: t > 8000 && t < 8300 ? "limited" : "normal" }));
  assert.equal(blink[0]?.result, "held");
  const anchorGone = run(new HoldCheck(), 21_000, (t) => ({ f: { unlocatedMs: t > 15_000 ? t - 15_000 : 0 } }));
  assert.equal(anchorGone[0]?.result, "lost");
});

test("a figure not yet drawn is not watched; a re-placed figure gets a fresh window", () => {
  const h = new HoldCheck();
  assert.deepEqual(
    run(h, 25_000, () => ({ f: { visible: false } })),
    [],
  );
  const v = run(h, 45_000, (t) => ({ f: { anchorId: t < 10_000 ? "a1" : "a2" } }));
  assert.equal(v.length, 1, "only the placement that lived 20 s is judged");
});

test("the verdict is counted on the phone and kept by the collector", () => {
  const data = new Map<string, string>();
  const store: Storage = {
    get: (k) => data.get(k) ?? null,
    set: (k, v) => void data.set(k, v),
    remove: (k) => void data.delete(k),
  };
  const sent: PilotEvent[] = [];
  const log = new PilotLog(store, "falls-park-sioux-falls", (e) => sent.push(e));
  log.started("park");
  log.held("held", "woolly-mammoth");
  log.held("moved", "settler");
  assert.deepEqual(log.counts().held, { held: 1, moved: 1 });
  assert.match(log.csv(), /figure first 20 s,held,1/);
  const kept = acceptEvent(sent.at(-1), new Date("2027-05-01T15:00:00Z"));
  assert.equal(kept?.held, "moved");
  assert.equal(kept?.figure, "settler");
  assert.equal(acceptEvent({ ...sent.at(-1), held: "teleported" }, new Date()), null);
});
