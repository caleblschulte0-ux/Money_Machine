// The pilot collector keeps only what the pilot needs: known fields, the
// Sioux Falls day, nothing about who sent it. Run against the real Worker
// handler with an in-memory stand-in for its database.

import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptEvent, centralDay, exportLines, type CollectedEvent } from "../src/core/collect.ts";
import { PilotLog, type PilotEvent } from "../src/core/pilot.ts";
import { handle } from "../collector/worker.js";
import type { Storage } from "../src/core/ports.ts";

const memoryStorage = (): Storage => {
  const data = new Map<string, string>();
  return { get: (k) => data.get(k) ?? null, set: (k, v) => void data.set(k, v), remove: (k) => void data.delete(k) };
};

const AT = new Date("2027-05-02T03:30:00Z"); // 10:30 pm May 1 in Sioux Falls

test("a day is the Sioux Falls day, not the UTC one", () => {
  assert.equal(centralDay(AT), "2027-05-01");
  assert.equal(centralDay(new Date("2027-01-15T05:59:00Z")), "2027-01-14");
  assert.equal(centralDay(new Date("2027-01-15T06:00:00Z")), "2027-01-15");
});

test("only known fields survive; nothing identifying is kept", () => {
  const e = acceptEvent(
    {
      schema: "ori.pilot/1",
      tour: "falls-park-sioux-falls",
      event: "reached",
      stop: "falls",
      mode: "park",
      platform: "ios",
      visit: "0b7f6c1e-1f1a-4c55-9d1e-2b9e2b6f7a10",
      sign: "3",
      ip: "203.0.113.9",
      userAgent: "Mozilla/5.0",
      time: 1234567,
      lat: 43.55,
    },
    AT,
  );
  assert.deepEqual(e, {
    schema: "ori.pilot/1",
    tour: "falls-park-sioux-falls",
    event: "reached",
    day: "2027-05-01",
    mode: "park",
    platform: "ios",
    stop: "falls",
    visit: "0b7f6c1e-1f1a-4c55-9d1e-2b9e2b6f7a10",
    sign: "3",
  });
});

test("junk is refused, not half-kept", () => {
  const base = { schema: "ori.pilot/1", tour: "falls-park-sioux-falls" };
  for (const bad of [
    null,
    [],
    "x",
    { ...base, event: "hacked" },
    { ...base, schema: "other", event: "opened" },
    { ...base, tour: "Falls Park!", event: "opened" },
    { ...base, event: "reached" },
    { ...base, event: "rated", stars: 9 },
    { ...base, event: "recommend", yes: "yes" },
    { ...base, event: "ar", result: "teleported" },
    { ...base, event: "feedback", feedback: { text: "  ", from: "" } },
  ])
    assert.equal(acceptEvent(bad, AT), null, JSON.stringify(bad));
  assert.equal(acceptEvent({ ...base, event: "opened" }, AT, new Set(["other-park"])), null);
});

test("feedback is trimmed to the phone's own limits", () => {
  const e = acceptEvent(
    {
      schema: "ori.pilot/1",
      tour: "falls-park-sioux-falls",
      event: "feedback",
      feedback: { text: "x".repeat(900) + "\u0007", from: "Sam, Omaha", quoteOk: true, stars: 5, email: "a@b.c" },
    },
    AT,
  );
  assert.equal(e?.feedback?.text.length, 600);
  assert.deepEqual({ ...e?.feedback, text: "" }, { text: "", from: "Sam, Omaha", quoteOk: true, stars: 5 });
});

/** A D1 stand-in with exactly the calls the Worker makes. */
function fakeDb() {
  const rows: { day: string; body: string }[] = [];
  return {
    rows,
    prepare(sql: string) {
      let args: string[] = [];
      return {
        bind(...a: string[]) {
          args = a;
          return this;
        },
        run() {
          assert.match(sql, /^INSERT INTO events/);
          rows.push({ day: args[0]!, body: args[1]! });
          return Promise.resolve({});
        },
        all() {
          return Promise.resolve({ results: rows.map((r) => ({ body: r.body })) });
        },
        first() {
          return Promise.resolve({ n: rows.length });
        },
      };
    },
  };
}

test("everything the phone sends on a real visit is kept, and exports as the results page reads it", async () => {
  const db = fakeDb();
  const env = { DB: db, EXPORT_TOKEN: "s3cret-token", TOURS: "falls-park-sioux-falls" };
  const sent: PilotEvent[] = [];
  const log = new PilotLog(memoryStorage(), "falls-park-sioux-falls", (e) => sent.push(e), {
    sign: "4",
    newVisit: () => "visit-0001-abcd",
  });
  log.opened("android");
  log.started("park");
  log.reached("falls");
  log.reached("mill");
  log.completed();
  log.rate(5);
  log.recommend(true);
  log.ar("anchored");
  log.feedback({ text: "Loved the mammoth", from: "Sioux Falls", quoteOk: true, stars: 5 });
  assert.ok(sent.length >= 9);

  for (const e of sent) {
    const r = await handle(
      new Request("https://ori-pilot.example/e", {
        method: "POST",
        body: JSON.stringify(e),
        headers: { "content-type": "text/plain" },
      }),
      env,
      AT,
    );
    assert.equal(r.status, 204, e.event);
    assert.equal(r.headers.get("access-control-allow-origin"), "*");
  }
  assert.equal(db.rows.length, sent.length);
  assert.ok(db.rows.every((r) => r.day === "2027-05-01" && !/203\.|Mozilla|T\d\d:/.test(r.body)));

  const denied = await handle(new Request("https://ori-pilot.example/export?token=nope"), env);
  assert.equal(denied.status, 403);
  const out = await handle(new Request("https://ori-pilot.example/export?token=s3cret-token"), env);
  const lines = (await out.text())
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as CollectedEvent);
  assert.deepEqual(
    lines.map((l) => l.event),
    sent.map((e) => e.event),
  );
  // "opened" comes before a tour starts, so it carries no visit yet
  assert.ok(lines.filter((l) => l.event !== "opened").every((l) => l.visit === "visit-0001-abcd" && l.sign === "4"));
  assert.equal(exportLines([]), "");
});

test("the Worker refuses what isn't an event, and a body too big to be one", async () => {
  const env = { DB: fakeDb(), EXPORT_TOKEN: "t0ken-long-enough" };
  const post = (body: string) => handle(new Request("https://x/e", { method: "POST", body }), env, AT);
  assert.equal((await post("not json")).status, 400);
  assert.equal((await post(JSON.stringify({ hello: 1 }))).status, 422);
  assert.equal((await post("x".repeat(5000))).status, 413);
  assert.equal((await handle(new Request("https://x/nope"), env)).status, 404);
  // no token configured = no export at all
  assert.equal((await handle(new Request("https://x/export?token="), { DB: fakeDb() })).status, 403);
});
