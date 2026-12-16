// The Snap Specs port (ports/lens), run headless on a fake pair of Specs
// (test/fakespecs.ts): the Falls Park package moved into a parking lot, the
// wearer walking it with GPS and compass error, Lens Studio's centimetres and
// its own turned-and-shifted world, World Query hits, AnchorModule anchors and
// Custom Locations. This is acceptance test 2 of docs/PORTING.md for the Specs
// port, as far as it can be run without a pair: the same tour logic, through
// the port's adapters, gives the same stops, narration and figures.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { bearing as bearingOf, distance } from "../src/core/geo.ts";
import { ARRIVE_HEIGHTS, figureById } from "../src/core/figures.ts";
import { relocate } from "../src/core/relocate.ts";
import { compose, groundDist, toRad, vec, yawQuat, type Pose, type Vec3 } from "../src/core/space.ts";
import { figurePosition, targetBearing } from "../src/core/tour.ts";
import { offset } from "../src/core/geo.ts";
import { isLevel } from "../src/core/anchoring.ts";
import type { Tour, TourMap } from "../src/core/types.ts";
import {
  createSpecsTour,
  lensPlacement,
  specsLive,
  type SpecsFrame,
  type SpecsTour,
  type SpecsTourDeps,
} from "../ports/lens/runtime.ts";
import { FrameScheduler, seededStorage, lensStorage } from "../ports/lens/platform.ts";
import { customHandle, customSeeds, parseCustomHandle, validateSites } from "../ports/lens/sites.ts";
import { surfaceQuat, CM_PER_M } from "../ports/lens/convert.ts";
import { arrowChar } from "../ports/lens/display.ts";
import { FakeCloud, FakeSpecs, world } from "./fakespecs.ts";
import { ORIGIN } from "./fakeworld.ts";
import { PKG, ROOT, readJson } from "./helpers.ts";

const BASE = "content/falls-park/";

/** The real package, moved into a parking lot around ORIGIN, as the files a Lens would bundle. */
function lotFiles(extra: Record<string, string> = {}): { files: Map<string, string>; tour: Tour } {
  const raw = readJson<Tour>(join(PKG, "tour.json"));
  const map = readJson<TourMap>(join(PKG, "map.json"));
  const { tour, map: lotMap } = relocate(raw, ORIGIN, { facingDeg: 0 });
  void map;
  const files = new Map<string, string>([
    [`${BASE}tour.json`, JSON.stringify(tour)],
    [`${BASE}map.json`, JSON.stringify(lotMap)],
  ]);
  for (const s of tour.stops)
    if (s.narration.cues) files.set(BASE + s.narration.cues, readFileSync(join(PKG, s.narration.cues), "utf8"));
  for (const [k, v] of Object.entries(extra)) files.set(k, v);
  return { files, tour };
}

/** Track lengths from the cue files, so the fake plays each narration as long as the real one. */
function trackSeconds(tour: Tour, files: Map<string, string>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of tour.stops) {
    if (!s.narration.audio || !s.narration.cues) continue;
    const cues = JSON.parse(files.get(BASE + s.narration.cues) ?? "[]") as { end: number }[];
    out[`track:${BASE}${s.narration.audio}`] = (cues.at(-1)?.end ?? 10) + 0.5;
  }
  return out;
}

async function boot(
  specs: FakeSpecs,
  files: Map<string, string>,
  tour: Tour,
  more: Partial<SpecsTourDeps> = {},
): Promise<SpecsTour> {
  const tracks = new Map<string, unknown>();
  for (const s of tour.stops)
    if (s.narration.audio) tracks.set(BASE + s.narration.audio, `track:${BASE}${s.narration.audio}`);
  const rt = await createSpecsTour({
    nowMs: specs.nowMs,
    base: BASE,
    files,
    tracks,
    camera: specs.camera,
    location: specs.location,
    headingOf: specs.headingOf,
    hits: specs.hits,
    anchors: specs.anchors,
    locations: specs.locations,
    store: specs.store,
    panel: specs.panel,
    audio: specs.audio,
    ...more,
  });
  await rt.start();
  return rt;
}

interface Run {
  specs: FakeSpecs;
  rt: SpecsTour;
  events: string[];
  captions: Set<string>;
  /** real-world positions each figure's ANCHORED pose was at, by figure id */
  drawn: Map<string, Vec3[]>;
  /** what the Lens drew each frame (walk-in pose in the real world, clip weights), by figure id */
  shown: Map<string, { at: Vec3; anchor: Vec3; clips: Map<string, number>; walking: boolean }[]>;
  last: SpecsFrame | null;
}

/** One Lens frame. Frames are separate turns of the event loop on a device, so promises settle between them. */
async function frame(r: Run, ms = 100): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  r.specs.advance(ms);
  const f = r.rt.update();
  r.last = f;
  if (r.specs.panel.caption.text) r.captions.add(r.specs.panel.caption.text);
  if (!f) return;
  for (const d of f.draws) {
    if (!d.view.visible) continue;
    const list = r.shown.get(d.view.id) ?? [];
    list.push({
      at: r.specs.inWorld(d.pose),
      anchor: r.specs.inWorld(d.view.pose),
      clips: new Map(d.clips),
      walking: d.walking,
    });
    r.shown.set(d.view.id, list);
  }
  for (const fig of f.figures.stage.figures) {
    if (!fig.visible) continue;
    const list = r.drawn.get(fig.id) ?? [];
    list.push(r.specs.inWorld(fig.pose));
    r.drawn.set(fig.id, list);
  }
}

/** Walk in a straight line at 1.3 m/s, looking where you go. */
async function walk(r: Run, to: Vec3): Promise<void> {
  const from = vec(r.specs.head.position.x, 0, r.specs.head.position.z);
  const d = groundDist(from, to);
  const steps = Math.max(1, Math.ceil(d / 0.13));
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const at = vec(from.x + (to.x - from.x) * k, 0, from.z + (to.z - from.z) * k);
    r.specs.stand(at, vec(to.x + (to.x - from.x), 0, to.z + (to.z - from.z)));
    await frame(r);
  }
}

/** Stand still at a stop facing its landmark until its narration is over (or maxS). */
async function visit(r: Run, stopId: string, maxS = 120): Promise<void> {
  const stop = r.rt.session.tour.stops.find((s) => s.id === stopId)!;
  const at = world(stop.position);
  await walk(r, at);
  const b = toRad(targetBearing(stop));
  const facing = vec(at.x + Math.sin(b) * 10, 0, at.z - Math.cos(b) * 10);
  r.specs.stand(at, facing);
  for (let i = 0; i < maxS * 10; i++) {
    await frame(r);
    if (r.rt.session.engine.state.visited.has(stopId)) break;
  }
  // a few more seconds standing there, looking at the figure if it has one
  for (let i = 0; i < 30; i++) await frame(r);
}

async function start(
  o: ConstructorParameters<typeof FakeSpecs>[1] = {},
  extra: Record<string, string> = {},
  cloud?: FakeCloud,
  more: Partial<SpecsTourDeps> = {},
): Promise<Run> {
  const { files, tour } = lotFiles(extra);
  const specs = new FakeSpecs(cloud, { trackSeconds: trackSeconds(tour, files), ...o });
  specs.stand(vec(0, 0, 0), vec(0, 0, -10));
  const rt = await boot(specs, files, tour, more);
  const r: Run = { specs, rt, events: [], captions: new Set(), drawn: new Map(), shown: new Map(), last: null };
  rt.session.observe({ event: (e) => r.events.push(`${e.type}${"stop" in e && e.stop ? `:${e.stop.id}` : ""}`) });
  for (let i = 0; i < 30; i++) await frame(r);
  return r;
}

/** Where the package says a stop's figure stands, in the real world. */
function intended(r: Run, stopId: string): Vec3 {
  const stop = r.rt.session.tour.stops.find((s) => s.id === stopId)!;
  return world(figurePosition(stop, stop.figure!));
}

const spread = (pts: Vec3[]): number => {
  const a = pts[0]!;
  return Math.max(...pts.map((p) => groundDist(p, a)));
};

test("the whole tour plays on the fake Specs: every stop in order, narrated, captioned, done", async () => {
  const r = await start();
  for (const s of r.rt.session.tour.stops) await visit(r, s.id);
  const order = r.rt.session.tour.stops.map((s) => s.id);
  assert.deepEqual(
    r.events.filter((e) => e.startsWith("narrate")),
    order.map((id) => `narrate:${id}`),
  );
  assert.ok(r.events.includes("tour-done"), `no tour-done in ${r.events.join(", ")}`);
  // each stop's real track played through the AudioComponent, except a held
  // stop (the Dakota stop, pending THPO review): it plays nothing and the
  // panel says why
  const stops = r.rt.session.tour.stops;
  const held = stops.filter((s) => s.narration.held);
  assert.equal(r.specs.played.length, order.length - held.length);
  for (const s of held) assert.ok(r.captions.has(s.narration.held!), `the panel never said why ${s.id} is held`);
  // captions came from the cue files, not just the first sentence
  const cueLines = stops
    .filter((s) => !s.narration.held)
    .flatMap((s) =>
      (JSON.parse(readFileSync(join(ROOT, s.narration.cues!), "utf8")) as { text: string }[]).map((c) => c.text),
    );
  const seen = cueLines.filter((l) => r.captions.has(l)).length;
  assert.ok(seen >= cueLines.length * 0.8, `only ${seen} of ${cueLines.length} cue lines reached the panel`);
});

test("on the fake Specs each stop's figure goes down near its spot with no tap, and stays put", async () => {
  const r = await start();
  for (const s of r.rt.session.tour.stops) await visit(r, s.id);
  const withFigure = r.rt.session.tour.stops.filter((s) => s.figure);
  assert.ok(withFigure.length >= 2);
  for (const s of withFigure) {
    const pts = r.drawn.get(`stop:${s.id}`);
    assert.ok(pts && pts.length > 10, `${s.id}: figure never drawn`);
    // near: GPS 2 m east and compass 3 degrees out, on a parking-lot scale
    const off = groundDist(pts[0]!, intended(r, s.id));
    assert.ok(off < 4, `${s.id}: ${off.toFixed(2)} m from its spot`);
    // put: once down it does not move in the real world, though the wearer walked
    assert.ok(spread(pts) < 0.01, `${s.id}: moved ${spread(pts).toFixed(3)} m while drawn`);
    // on the ground (ground is y = 0)
    assert.ok(Math.abs(pts[0]!.y) < 0.05, `${s.id}: ${pts[0]!.y.toFixed(2)} m off the ground`);
  }
  // the Dakota stop has no figure until the Dakota THPOs advise
  assert.equal(r.drawn.get("stop:dakota"), undefined);
});

test("a Custom Location puts the figure on THE spot, whatever GPS and the compass say", async () => {
  // a scan of the falls stop, made on some earlier day, its origin turned and away from the stop
  const probe = lotFiles().tour;
  const falls = probe.stops.find((s) => s.id === "falls")!;
  const spot = world(offset(falls.position, 3, 90));
  const origin: Pose = { position: spot, orientation: yawQuat(0.7) };
  const site = { locationId: "FALLSTEST01", at: vec(1.5, 0, -2), yawDeg: 40 };
  const sites = JSON.stringify({ sites: { falls: site } });
  const r = await start(
    { scans: { FALLSTEST01: origin }, gpsErrEastM: 7, compassErrDeg: 14, accuracyM: 8 },
    { "config/specs-sites.json": sites },
  );
  await visit(r, "falls");
  const pts = r.drawn.get("stop:falls");
  assert.ok(pts && pts.length > 10, "figure never drawn");
  const want = compose(origin, { position: site.at, orientation: yawQuat(toRad(site.yawDeg)) }).position;
  assert.ok(groundDist(pts[0]!, want) < 0.01, `${groundDist(pts[0]!, want).toFixed(3)} m from the scanned spot`);
  assert.ok(spread(pts) < 0.01);
});

test("no scan found in time: the figure falls back to GPS and compass, as on a phone", async () => {
  const probe = lotFiles().tour;
  const falls = probe.stops.find((s) => s.id === "falls")!;
  // the scan exists but the wearer never gets close enough for the glasses to recognise it
  const far: Pose = { position: world(offset(falls.position, 200, 0)), orientation: yawQuat(0) };
  const sites = JSON.stringify({
    sites: { falls: { locationId: "FALLSTEST01", at: { x: 0, y: 0, z: 0 }, yawDeg: 0 } },
  });
  const r = await start({ scans: { FALLSTEST01: far }, findRangeM: 5 }, { "config/specs-sites.json": sites });
  await visit(r, "falls", 150);
  const pts = r.drawn.get("stop:falls");
  assert.ok(pts && pts.length > 0, "figure never drawn after the scan was not found");
  assert.ok(groundDist(pts[0]!, intended(r, "falls")) < 4);
});

test("a saved anchor brings the figure back to the same spot after the Lens restarts", async () => {
  const cloud = new FakeCloud();
  const a = await start({}, {}, cloud);
  await visit(a, "falls");
  const first = a.drawn.get("stop:falls")?.[0];
  assert.ok(first, "first visit: no figure");
  assert.ok(
    [...cloud.store.keys()].some((k) => k.endsWith(":falls")),
    "no anchor handle stored",
  );
  a.rt.stop();

  // a new day, a new Lens session: tracking starts somewhere else entirely, GPS is worse
  const b = await start(
    { lensFromWorld: { position: vec(-20, 0.3, 11), orientation: yawQuat(-2.2) }, gpsErrEastM: -6 },
    {},
    cloud,
  );
  await visit(b, "falls");
  const again = b.drawn.get("stop:falls")?.[0];
  assert.ok(again, "second visit: no figure");
  assert.ok(groundDist(first, again) < 0.01, `came back ${groundDist(first, again).toFixed(3)} m away`);
});

test("without the anchor module the figure is still placed, held by tracking alone", async () => {
  const r = await start({ noAnchors: true });
  await visit(r, "falls");
  const pts = r.drawn.get("stop:falls");
  assert.ok(pts && pts.length > 10);
  assert.ok(spread(pts) < 0.01);
});

test("the wearer's panel: guide words while walking, only the caption while the scene is up", async () => {
  const r = await start();
  await frame(r);
  assert.match(r.specs.panel.title.text, /Stop 1/);
  assert.ok(r.specs.panel.shown);
  // stand at stop 1 facing the falls: the scene comes up, the panel keeps to the caption
  const seen: { title: string; caption: string; showing: boolean }[] = [];
  const stop = r.rt.session.tour.stops[0]!;
  const at = world(stop.position);
  await walk(r, at);
  const b = toRad(targetBearing(stop));
  r.specs.stand(at, vec(at.x + Math.sin(b) * 10, 0, at.z - Math.cos(b) * 10));
  for (let i = 0; i < 200; i++) {
    await frame(r);
    const p = r.specs.panel;
    seen.push({
      title: p.title.on ? p.title.text : "",
      caption: p.caption.on ? p.caption.text : "",
      showing: r.rt.session.engine.state.showing != null,
    });
  }
  const during = seen.filter((x) => x.showing);
  assert.ok(during.length > 20, "the scene never came up");
  // the figure's prompt may speak while it is being placed; otherwise no guide line over the scene
  assert.ok(during.filter((x) => x.title === "").length > during.length / 2);
  assert.ok(
    during.some((x) => x.caption !== ""),
    "no caption while the narration played",
  );
});

test("units and conventions at the Lens boundary", () => {
  assert.equal(CM_PER_M, 100);
  const p = lensPlacement({ position: vec(1, 2, -3), orientation: yawQuat(0.5) });
  assert.deepEqual(p.position, { x: 100, y: 200, z: -300 });
  // a hit on level ground is level by the core's rule, whatever the yaw; a wall is not
  for (const yaw of [0, 1, -2.5]) {
    assert.ok(isLevel({ position: vec(0, 0, 0), orientation: surfaceQuat(vec(0, 1, 0), yaw) }));
    assert.ok(!isLevel({ position: vec(0, 0, 0), orientation: surfaceQuat(vec(1, 0, 0), yaw) }));
  }
  assert.ok(isLevel({ position: vec(0, 0, 0), orientation: surfaceQuat(vec(0.1, 1, 0.05), 0.3) }));
  assert.equal(arrowChar(null), "");
  assert.equal(arrowChar(0), "↑");
  assert.equal(arrowChar(88), "→");
  assert.equal(arrowChar(-90), "←");
});

test("the frame scheduler runs jobs on time and never in a burst", () => {
  let now = 0;
  const s = new FrameScheduler({ now: () => now });
  let n = 0;
  const off = s.every(250, () => n++);
  now = 240;
  s.tick();
  assert.equal(n, 0);
  now = 250;
  s.tick();
  assert.equal(n, 1);
  now = 5000; // the Lens stalled
  s.tick();
  assert.equal(n, 2);
  off();
  now = 6000;
  s.tick();
  assert.equal(n, 2);
});

test("Custom Location handles and seeds: round trip, validation, and seeds under stored values", () => {
  const site = { locationId: "ZDB3WPGEL6BA", at: vec(1.25, 0, -3.5), yawDeg: 90 };
  assert.deepEqual(parseCustomHandle(customHandle(site)), site);
  assert.equal(parseCustomHandle("anchor:abc"), null);
  const seeds = customSeeds("ori-figure-anchor:falls-park", { falls: site });
  const data = new Map<string, string>();
  const base = lensStorage({
    getString: (k) => data.get(k) ?? "",
    putString: (k, v) => void data.set(k, v),
    has: (k) => data.has(k),
    remove: (k) => void data.delete(k),
  });
  const st = seededStorage(base, seeds);
  assert.equal(st.get("ori-figure-anchor:falls-park:falls"), customHandle(site));
  st.remove("ori-figure-anchor:falls-park:falls"); // a failed restore forgets: the seed is still there next visit
  assert.equal(st.get("ori-figure-anchor:falls-park:falls"), customHandle(site));
  st.set("ori-figure-anchor:falls-park:mill", "anchor:x");
  assert.equal(st.get("ori-figure-anchor:falls-park:mill"), "anchor:x");
  assert.equal(st.get("nothing"), null);
  assert.deepEqual(validateSites({ sites: { falls: site } }, ["falls", "mill"]), []);
  assert.equal(validateSites({ sites: { nowhere: { locationId: "x" } } }, ["falls"]).length, 4);
});

test("the committed specs-sites.json is valid and honest about what has been scanned", () => {
  const raw = readJson<{ sites: Record<string, unknown>; note: string }>(join(ROOT, "config", "specs-sites.json"));
  const tour = readJson<Tour>(join(PKG, "tour.json"));
  assert.deepEqual(
    validateSites(
      raw,
      tour.stops.map((s) => s.id),
    ),
    [],
  );
  // nobody has scanned Falls Park with a pair of Specs yet: no invented Location IDs
  assert.deepEqual(raw.sites, {});
  assert.match(raw.note, /not scanned/i);
  void distance;
});

test("on Specs the mammoth walks into its spot: the anchor never moves, the drawn figure closes on it, then idles", async () => {
  const r = await start();
  await visit(r, "falls");
  const frames = r.shown.get("stop:falls");
  assert.ok(frames && frames.length > 20, "mammoth never drawn");
  const first = frames[0]!;
  // it starts about one figure height (3 m) behind its spot, on the ground
  const back0 = groundDist(first.at, first.anchor);
  assert.ok(back0 > 2.5 && back0 <= 3.01, `started ${back0.toFixed(2)} m from its spot`);
  assert.ok(Math.abs(first.at.y - first.anchor.y) < 0.01, "the walk-in left the ground");
  assert.equal(first.walking, true);
  assert.equal(first.clips.get("Walk"), 1);
  assert.equal(first.clips.get("Idle"), 0);
  // it only ever closes on the spot, and along a straight line
  let prev = back0;
  for (const f of frames) {
    const d = groundDist(f.at, f.anchor);
    assert.ok(d <= prev + 1e-9, "the walk-in went backwards");
    prev = d;
  }
  // the anchor itself never moved while it walked
  assert.ok(spread(frames.map((f) => f.anchor)) < 0.01);
  // it arrives ON the spot (one height at 0.17 heights a second: about 6 s) and ends in the idle
  const last = frames.at(-1)!;
  assert.ok(groundDist(last.at, last.anchor) < 1e-6, "never reached its spot");
  assert.equal(last.walking, false);
  assert.equal(last.clips.get("Idle"), 1);
  assert.equal(last.clips.get("Walk"), 0);
  const walkS = frames.filter((f) => f.walking).length / 10;
  const want = ARRIVE_HEIGHTS / figureById("woolly-mammoth")!.file.walk!.heightsPerS;
  assert.ok(Math.abs(walkS - want) < 0.3, `walked ${walkS} s, expected ${want.toFixed(1)}`);
  // the walk blends into the idle (weights in between for a moment), never a snap
  assert.ok(frames.some((f) => !f.walking && (f.clips.get("Idle") ?? 0) > 0 && (f.clips.get("Idle") ?? 0) < 1));
});

test("on Specs a figure with no walk clip just stands in its idle, and walkIn: false turns the walk off", async () => {
  const r = await start();
  for (const s of r.rt.session.tour.stops) await visit(r, s.id);
  const settler = r.shown.get("stop:mill");
  assert.ok(settler && settler.length > 10, "settler never drawn");
  for (const f of settler) {
    assert.ok(groundDist(f.at, f.anchor) < 1e-6);
    assert.equal(f.clips.get("Idle"), 1);
    assert.equal(f.clips.has("Walk"), false);
  }
  const still = await start({}, {}, undefined, { walkIn: false });
  await visit(still, "falls");
  const m = still.shown.get("stop:falls")!;
  assert.ok(m.every((f) => groundDist(f.at, f.anchor) < 1e-6 && !f.walking && f.clips.get("Idle") === 1));
});

test("the same-day switch on Specs: a closed stop is passed over, a closed tour does not start", async () => {
  const closedFalls = {
    schema: "ori.live/1",
    tour_open: true,
    closed_stops: [{ id: "falls", message: "Closed for ice." }],
  };
  const r = await start({}, {}, undefined, { live: closedFalls });
  assert.deepEqual([...r.rt.live.closed.keys()], ["falls"]);
  for (const s of r.rt.session.tour.stops) await visit(r, s.id, 60);
  assert.ok(!r.events.includes("narrate:falls"), r.events.join(", "));
  assert.equal(r.shown.get("stop:falls"), undefined, "a closed stop's figure was drawn");
  assert.ok(r.events.includes("narrate:mill"));

  const shut = { schema: "ori.live/1", tour_open: false, message: "The park is closed for a storm." };
  const c = await start({}, {}, undefined, { live: shut });
  assert.equal(c.rt.live.open, false);
  for (let i = 0; i < 20; i++) await frame(c);
  assert.equal(c.last, null);
  assert.equal(c.specs.panel.title.text, "The park is closed for a storm.");
  assert.equal(c.specs.played.length, 0);
});

test("the switch on Specs falls back: network, then the last good copy, then the bundled copy; a broken one never closes", () => {
  const tour = lotFiles().tour;
  const store = new Map<string, string>();
  const storage = {
    get: (k: string) => store.get(k) ?? null,
    set: (k: string, v: string) => void store.set(k, v),
    remove: (k: string) => void store.delete(k),
  };
  const bundledOpen = JSON.stringify({ schema: "ori.live/1", tour_open: true });
  // nothing anywhere: open
  assert.equal(specsLive(tour, undefined, storage).open, true);
  // a good network copy wins and is kept
  const shut = { schema: "ori.live/1", tour_open: false, message: "Closed." };
  assert.equal(specsLive(tour, shut, storage, bundledOpen).open, false);
  // no signal: the last good copy, not the bundled one
  assert.equal(specsLive(tour, undefined, storage, bundledOpen).open, false);
  // a broken network copy is ignored: still the last good one
  assert.equal(specsLive(tour, { tour_open: "nope" }, storage, bundledOpen).open, false);
  // a fresh pair with no memory uses the bundled copy
  store.clear();
  assert.equal(specsLive(tour, { broken: true }, storage, bundledOpen).open, true);
  assert.equal(specsLive(tour, undefined, storage, "{not json").open, true);
});

test("in Lens Studio's Preview (no GPS, compass or ground) the falls stop plays where the camera stands, mammoth and all", async () => {
  // no World Query ground (the Preview has none); the location service is not asked
  const r = await start({}, {}, undefined, { hits: undefined, simulate: { stopId: "falls" } });
  // the wearer looks ahead (camera -z) and stands still, as on opening the Preview
  r.specs.stand(vec(0, 0, 0), vec(0, 0, -10));
  for (let i = 0; i < 600 && !r.events.includes("narrate:falls"); i++) await frame(r);
  assert.ok(r.events.includes("narrate:falls"), `no narration: ${r.events.join(", ")}`);
  for (let i = 0; i < 300 && !(r.shown.get("stop:falls")?.length ?? 0); i++) await frame(r);
  for (let i = 0; i < 100; i++) await frame(r);
  const frames = r.shown.get("stop:falls");
  assert.ok(frames && frames.length > 20, "mammoth never drawn in the Preview");
  const last = frames.at(-1)!;
  // the tour puts the mammoth 9 m from the stop toward the falls, i.e. straight ahead here
  const stop = r.rt.session.tour.stops.find((s) => s.id === "falls")!;
  const ahead = groundDist(last.anchor, vec(0, 0, 0));
  assert.ok(Math.abs(ahead - stop.figure!.offset_m) < 1.5, `${ahead.toFixed(2)} m out`);
  assert.ok(Math.abs(last.anchor.x) < 1.5 && last.anchor.z < 0, `not ahead: ${JSON.stringify(last.anchor)}`);
  // on the stand-in floor, which is the real ground here
  assert.ok(Math.abs(last.anchor.y) < 0.05, `${last.anchor.y.toFixed(2)} m off the floor`);
  // it walked in, and the narration's captions reached the panel
  assert.equal(frames[0]!.walking, true);
  for (let i = 0; i < 300; i++) await frame(r);
  assert.ok(r.captions.size > 2, `only ${r.captions.size} captions`);
});

test("in the Preview, walking the camera walks the wearer on the map", async () => {
  const r = await start({}, {}, undefined, { hits: undefined, simulate: { stopId: "falls" } });
  r.specs.stand(vec(0, 0, 0), vec(0, 0, -10));
  for (let i = 0; i < 20; i++) await frame(r);
  const stop = r.rt.session.tour.stops.find((s) => s.id === "falls")!;
  const before = r.rt.session.engine.state.pos!;
  assert.ok(distance(before, stop.position) < 0.5);
  // 30 m to the camera's right while still facing the landmark: right of the landmark bearing on the map
  r.specs.stand(vec(30, 0, 0), vec(30, 0, -10));
  for (let i = 0; i < 20; i++) await frame(r);
  const after = r.rt.session.engine.state.pos!;
  assert.ok(Math.abs(distance(after, stop.position) - 30) < 1, `${distance(after, stop.position).toFixed(1)} m`);
  const b = (bearingOf(stop.position, after) - targetBearing(stop) + 360) % 360;
  assert.ok(Math.abs(b - 90) < 3, `moved at ${b.toFixed(1)} degrees from the landmark line, not 90`);
  // turning the camera to the right turns the compass clockwise
  r.specs.stand(vec(30, 0, 0), vec(40, 0, 0));
  for (let i = 0; i < 60; i++) await frame(r);
  const h = r.rt.session.engine.state.heading!;
  const turned = (h - targetBearing(stop) + 360) % 360;
  assert.ok(Math.abs(turned - 90) < 5, `heading turned ${turned.toFixed(1)} degrees, not 90 clockwise`);
});
