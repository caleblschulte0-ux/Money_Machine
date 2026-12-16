// Pilot counts, the same-day off switch, and closed stops in the engine.

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { TourEngine } from "../src/core/engine.ts";
import { liveState, OPEN, validateLive } from "../src/core/live.ts";
import { FEEDBACK_KEY, PILOT_KEY, PilotLog, pilotSummary, signCode, type PilotEvent } from "../src/core/pilot.ts";
import type { Storage } from "../src/core/ports.ts";
import { targetBearing } from "../src/core/tour.ts";
import { fallsPark, PKG, readJson } from "./helpers.ts";

const memory = (): Storage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    get: (k) => data.get(k) ?? null,
    set: (k, v) => void data.set(k, v),
    remove: (k) => void data.delete(k),
  };
};

test("pilot: counts park starts, stops reached, finishes, ratings and recommends", () => {
  const store = memory();
  const sent: PilotEvent[] = [];
  const log = new PilotLog(store, "falls-park-sioux-falls", (e) => sent.push(e));
  log.opened("ios");
  log.started("park");
  const obs = log.observer();
  const { tour } = fallsPark();
  for (const s of tour.stops) obs.event?.({ type: "narrate", stop: s, t: 0 });
  obs.event?.({ type: "tour-done", t: 0 });
  assert.ok(log.rate(5));
  assert.ok(log.rate(4));
  assert.equal(log.rate(0), false);
  assert.equal(log.rate(4.5), false);
  log.recommend(true);
  const sum = pilotSummary(
    log.counts(),
    tour.stops.map((s) => s.id),
  );
  assert.deepEqual(sum, {
    starts: 1,
    reachedFirst: 1,
    reachedLast: 1,
    completed: 1,
    rating: 4.5,
    ratings: 2,
    recommendPct: 100,
  });
  // survives a reload
  assert.equal(new PilotLog(store, "falls-park-sioux-falls").counts().modes.park?.completed, 1);
  assert.equal(sent.length, 1 + 1 + tour.stops.length + 1 + 2 + 1);
});

test("pilot: nothing that identifies a person is kept or sent", () => {
  const store = memory();
  const sent: PilotEvent[] = [];
  const log = new PilotLog(store, "t", (e) => sent.push(e));
  log.opened("android");
  log.started("park");
  log.reached("falls");
  log.rate(3);
  const allowed = new Set([
    "schema",
    "tour",
    "event",
    "mode",
    "platform",
    "stop",
    "stars",
    "yes",
    "visit",
    "sign",
    "result",
  ]);
  for (const e of sent) for (const k of Object.keys(e)) assert.ok(allowed.has(k), `event carries ${k}`);
  const kept = store.data.get(PILOT_KEY) ?? "";
  assert.doesNotMatch(kept, /"(lat|lon|time|date|id|ip|email|name|device)"/i);
});

test("pilot: demos and tests never count as park visits", () => {
  const log = new PilotLog(memory(), "t");
  log.started("meeting");
  log.reached("falls");
  log.completed();
  const sum = pilotSummary(log.counts(), ["falls"]);
  assert.equal(sum.starts, 0);
  assert.equal(sum.completed, 0);
  assert.equal(log.counts().modes.meeting?.completed, 1);
});

test("pilot: a damaged record starts again rather than breaking the tour", () => {
  const store = memory();
  store.set(PILOT_KEY, "{not json");
  const log = new PilotLog(store, "t");
  log.started("park");
  assert.equal(log.counts().modes.park?.started, 1);
});

test("live: the package's own switch file is valid and open", () => {
  const raw = readJson<unknown>(join(PKG, "live.json"));
  assert.deepEqual(validateLive(raw), []);
  const { tour } = fallsPark();
  const st = liveState(tour, raw)!;
  assert.equal(st.open, true);
  assert.equal(st.closed.size, 0);
});

test("live: closing the tour, one stop, or every stop", () => {
  const { tour } = fallsPark();
  const shut = liveState(tour, { schema: "ori.live/1", tour_open: false, message: "Flooding: closed today." })!;
  assert.equal(shut.open, false);
  assert.equal(shut.message, "Flooding: closed today.");
  const one = liveState(tour, {
    schema: "ori.live/1",
    tour_open: true,
    closed_stops: [{ id: "mill" }, { id: "nope" }],
  })!;
  assert.equal(one.open, true);
  assert.deepEqual([...one.closed.keys()], ["mill"]);
  assert.match(one.closed.get("mill")!, /closed today/);
  const all = liveState(tour, {
    schema: "ori.live/1",
    tour_open: true,
    closed_stops: tour.stops.map((s) => ({ id: s.id })),
  })!;
  assert.equal(all.open, false, "every stop closed is the tour closed");
});

test("live: a broken switch file is ignored, never read as open or closed", () => {
  const { tour } = fallsPark();
  assert.equal(liveState(tour, null), null);
  assert.equal(liveState(tour, { schema: "ori.live/1", tour_open: "no" }), null);
  assert.equal(liveState(tour, { schema: "other", tour_open: false }), null);
  assert.equal(OPEN.open, true);
});

test("engine: a closed stop is passed over, never shown, and the tour still completes", () => {
  const { tour } = fallsPark();
  const events: string[] = [];
  const e = new TourEngine(tour, {
    closed: new Set(["dakota"]),
    onEvent: (ev) => events.push(ev.type === "tour-done" ? "done" : `${ev.type}:${ev.stop.id}`),
  });
  let t = 0;
  const visit = (id: string, finish: boolean): void => {
    const s = tour.stops.find((x) => x.id === id)!;
    for (let k = 0; k < 20; k++) {
      t += 250;
      e.location({ t, pos: s.position, accuracy: 4, speed: 0 });
      e.heading(targetBearing(s), t);
    }
    if (finish) e.narrationEnded(id, t);
  };
  visit("falls", true);
  assert.equal(e.state.nextId, "mill", "the closed stop was not skipped");
  visit("dakota", false);
  assert.equal(e.state.showing, null, "a closed stop showed its scene");
  visit("mill", true);
  assert.deepEqual(events, ["narrate:falls", "stop-done:falls", "narrate:mill", "stop-done:mill", "done"]);
  assert.deepEqual(
    e.openStops.map((s) => s.id),
    ["falls", "mill"],
  );
});

test("pilot: a visit id per tour started (never kept), the sign code, and figure results", () => {
  const store = memory();
  const sent: PilotEvent[] = [];
  let n = 0;
  const log = new PilotLog(store, "t", (e) => sent.push(e), { sign: signCode("3"), newVisit: () => `v${++n}` });
  log.started("park");
  log.reached("falls");
  log.ar("quicklook");
  log.started("park");
  assert.deepEqual(
    sent.map((e) => e.visit),
    ["v1", "v1", "v1", "v2"],
  );
  assert.ok(sent.every((e) => e.sign === "3"));
  assert.doesNotMatch(store.data.get(PILOT_KEY) ?? "", /v1|v2/, "the visit id was stored");
  assert.equal(log.counts().signs?.["3"], 2);
  assert.equal(log.counts().ar?.quicklook, 1);
  assert.equal(signCode("7"), "7");
  for (const bad of [null, "", "abc", "123", "1;drop"]) assert.equal(signCode(bad), null);
  assert.match(log.csv(), /^what,detail,count\n/);
  assert.match(log.csv(), /park started,,2/);
  assert.match(log.csv(), /park start from sign,3,2/);
});

test("pilot: feedback is optional, trimmed, capped, and only what the visitor typed", () => {
  const store = memory();
  const log = new PilotLog(store, "t");
  assert.equal(log.feedback({ text: "  ", from: "" }), null);
  const f = log.feedback({ text: "Loved the mammoth! ".repeat(100), from: " Omaha ", quoteOk: true, stars: 5 })!;
  assert.equal(f.from, "Omaha");
  assert.ok(f.text.length <= 600);
  assert.equal(f.quoteOk, true);
  for (let i = 0; i < 60; i++) log.feedback({ text: `n${i}` });
  const kept = JSON.parse(store.data.get(FEEDBACK_KEY)!) as unknown[];
  assert.equal(kept.length, 50);
  assert.doesNotMatch(store.data.get(PILOT_KEY) ?? "", /Omaha|mammoth/, "feedback leaked into the counts");
});
