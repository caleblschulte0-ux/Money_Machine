// Every destination is content files only. Each folder under content/ is held
// to the same rules: valid to the player and the JSON Schema, narration audio
// that says its words, every file it names present and cached offline, every
// figure a real model, and a route that runs start -> stops in order. A new
// site made from the template (tools/new_site.py) is valid before anyone
// edits it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";

import { FIGURES } from "../src/core/figures.ts";
import { prepareTour, validateTour } from "../src/core/tour.ts";
import type { Tour, TourMap } from "../src/core/types.ts";
import { ROOT, readJson } from "./helpers.ts";

const ajv = new Ajv2020({ allErrors: true, strict: false });
const tourSchema = ajv.compile(readJson(join(ROOT, "schemas", "ori.tour-1.schema.json")));
const offline = new Set(readJson<{ files: string[] }>(join(ROOT, "offline.json")).files);
const SITES = readdirSync(join(ROOT, "content"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);

test("there is more than one destination, so nothing can quietly assume Falls Park", () => {
  assert.ok(SITES.includes("falls-park"));
  assert.ok(SITES.length >= 2, SITES.join(", "));
});

for (const site of SITES) {
  const dir = join(ROOT, "content", site);
  const raw = readJson<Tour>(join(dir, "tour.json"));
  const map = readJson<TourMap>(join(dir, "map.json"));

  test(`${site}: valid to the player and the schema, and loads`, () => {
    assert.ok(tourSchema(raw), JSON.stringify(tourSchema.errors));
    assert.deepEqual(validateTour(raw), []);
    assert.doesNotThrow(() => prepareTour(structuredClone(raw), structuredClone(map)));
    assert.ok(existsSync(join(dir, "live.json")), "every site has its same-day off switch");
  });

  test(`${site}: narration audio says its words, captions match`, () => {
    for (const s of raw.stops) {
      const n = s.narration;
      if (n.held) continue;
      assert.ok(n.audio && n.cues, `${s.id}: no audio yet; run tools/make_narration.py --tour ${site}`);
      const sha = createHash("sha256").update(n.text).digest("hex").slice(0, 16);
      assert.equal(n.text_sha, sha, `${s.id}: text changed since the audio was made`);
      const cues = readJson<{ text: string }[]>(join(dir, n.cues));
      assert.equal(cues.map((c) => c.text).join(" "), n.text.replace(/\s+/g, " ").trim());
    }
  });

  test(`${site}: every file it names exists and is cached for offline use`, () => {
    const named = [
      raw.backdrop,
      ...raw.stops.flatMap((s) => [
        s.narration.audio,
        s.narration.cues,
        s.scene.image,
        ...(s.scene.layers ?? []).map((l) => l.src),
      ]),
    ].filter((p): p is string => !!p);
    for (const p of named) {
      assert.ok(existsSync(join(dir, p)), `${p} missing`);
      assert.ok(offline.has(`content/${site}/${p}`), `${p} not in offline.json; run npm run build`);
    }
    for (const f of ["tour.json", "map.json"]) assert.ok(offline.has(`content/${site}/${f}`), f);
  });

  test(`${site}: figures are real models, the route runs start -> stops in order`, () => {
    for (const s of raw.stops)
      if (s.figure)
        assert.ok(
          FIGURES.some((f) => f.id === s.figure?.model),
          `${s.id}: ${s.figure.model}`,
        );
    const order = ["start", ...[...raw.stops].sort((a, b) => a.order - b.order).map((s) => s.id)];
    assert.deepEqual(
      map.legs.map((l) => [l.from, l.to]),
      order.slice(1).map((id, i) => [order[i], id]),
    );
    for (const l of map.legs) assert.ok(l.metres >= 0 && l.line.length >= 2, `${l.from}->${l.to}`);
  });

  if (raw.sample)
    test(`${site}: a sample says so on its status and on every stop`, () => {
      assert.match(raw.status, /SAMPLE/);
      for (const s of raw.stops) assert.match(s.narration.text, /sample/i, s.id);
    });
}

test("a new site made from the template is valid before anyone edits it", () => {
  const into = mkdtempSync(join(tmpdir(), "ori-site-"));
  try {
    execFileSync("python3", [
      join(ROOT, "tools", "new_site.py"),
      "new",
      "test-site",
      "--title",
      'A "quoted" title',
      "--subtitle",
      "Somewhere, South Dakota",
      "--start",
      "43.7,-98.0",
      "--into",
      into,
    ]);
    const t = readJson<Tour>(join(into, "test-site", "tour.json"));
    const m = readJson<TourMap>(join(into, "test-site", "map.json"));
    assert.equal(t.title, 'A "quoted" title');
    assert.ok(tourSchema(t), JSON.stringify(tourSchema.errors));
    assert.deepEqual(validateTour(t), []);
    assert.doesNotThrow(() => prepareTour(t, m));
    assert.ok(readFileSync(join(into, "test-site", "live.json"), "utf8").includes("ori.live/1"));
  } finally {
    rmSync(into, { recursive: true, force: true });
  }
});
