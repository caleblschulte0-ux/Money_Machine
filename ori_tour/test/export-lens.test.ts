// The Lens Studio export (tools/export_lens.mjs) is self-contained: every
// script it writes imports only files it also wrote, with no ".ts" in an
// import path, and the whole Scripts/ tree type-checks on its own against the
// stand-in Lens globals. Lens Studio is the real judge; this catches a
// broken export before anyone carries it to a machine that has Lens Studio.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

import { ROOT } from "./helpers.ts";

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

test("the Lens export is self-contained and type-checks on its own", async () => {
  const out = mkdtempSync(join(tmpdir(), "ori-lens-"));
  try {
    const r = spawnSync(process.execPath, [join(ROOT, "tools", "export_lens.mjs"), "--out", out, "--no-figures"], {
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    const manifest = JSON.parse(readFileSync(join(out, "ori-lens.json"), "utf8")) as {
      textPaths: string[];
      trackPaths: string[];
      figureIds: string[];
      figures: { id: string; frontYawDeg: number; idleClip: string | null; walkClip: string | null }[];
    };
    assert.ok(manifest.textPaths.includes("content/falls-park/tour.json"));
    assert.ok(manifest.textPaths.includes("config/specs-sites.json"));
    // the same-day switch is bundled as the no-signal fallback
    assert.ok(manifest.textPaths.includes("content/falls-park/live.json"));
    // a held stop's draft words and audio are not in the Lens at all
    const tourJson = JSON.parse(readFileSync(join(ROOT, "content/falls-park/tour.json"), "utf8")) as {
      stops: { id: string; narration: { held?: string; audio?: string; cues?: string } }[];
    };
    const held = tourJson.stops.filter((s) => s.narration.held);
    assert.ok(held.length >= 1);
    for (const s of held)
      for (const p of [s.narration.audio, s.narration.cues].filter(Boolean))
        assert.ok(![...manifest.textPaths, ...manifest.trackPaths].some((x) => x.endsWith(p!)), `${p} exported`);
    assert.equal(manifest.trackPaths.length, tourJson.stops.length - held.length);
    assert.deepEqual(manifest.figureIds.sort(), ["settler", "woolly-mammoth"]);
    // each figure carries the catalogue's facing and clip names (the prefab is set up from these)
    const { FIGURES } = await import("../src/core/figures.ts");
    for (const f of manifest.figures) {
      const c = FIGURES.find((x) => x.id === f.id)!;
      assert.equal(f.frontYawDeg, c.file.frontYawDeg ?? 0, `${f.id} facing`);
      assert.equal(f.idleClip, c.file.idleClip);
      assert.equal(f.walkClip, c.file.walk?.clip ?? null);
    }
    assert.equal(manifest.figures.find((f) => f.id === "woolly-mammoth")?.walkClip, "Walk");
    for (const p of [...manifest.textPaths, ...manifest.trackPaths]) {
      const file = join(out, "Content", p.replace(/^content\//, ""));
      assert.ok(existsSync(file), `${p} not exported`);
    }

    const brief = readFileSync(join(out, "SETUP_WITH_CLAD.md"), "utf8");
    assert.match(brief, /ls-clad@ls-extensions/);
    assert.match(brief, /previewStop `falls`/);
    for (const f of manifest.figures) assert.ok(brief.includes(`\`${f.id}\``), `${f.id} missing from the brief`);
    assert.doesNotMatch(brief, /undefined|\[object /);

    const scripts = walk(join(out, "Scripts")).filter((f) => f.endsWith(".ts"));
    assert.ok(scripts.length > 25);
    for (const f of scripts) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)) {
        const spec = m[1]!;
        assert.ok(!spec.endsWith(".ts"), `${f}: import keeps .ts (${spec})`);
        assert.ok(existsSync(resolve(dirname(f), spec + ".ts")), `${f}: ${spec} does not resolve in the export`);
      }
    }

    // type-check the exported tree as Lens Studio would see it (extensionless imports)
    copyFileSync(join(ROOT, "ports", "lens", "component", "lens-globals.d.ts"), join(out, "lens-globals.d.ts"));
    writeFileSync(
      join(out, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ES2022",
          module: "ES2022",
          moduleResolution: "bundler",
          strict: true,
          lib: ["ES2023"],
          types: [],
          noEmit: true,
          skipLibCheck: true,
        },
        include: ["Scripts", "lens-globals.d.ts"],
      }),
    );
    const tsc = spawnSync(process.execPath, [join(ROOT, "node_modules", "typescript", "bin", "tsc"), "-p", out], {
      encoding: "utf8",
    });
    assert.equal(tsc.status, 0, tsc.stdout + tsc.stderr);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
