// Export the tour as a drop-in folder for a Lens Studio project (Snap Specs):
//
//   node tools/export_lens.mjs [--out <dir>] [--tour falls-park] [--no-figures] [--mp3]
//
// Writes <dir> (default build/lens/ORI), to be copied into a Lens Studio
// project's Assets/ folder:
//
//   Scripts/core/       src/core, as is, import paths made extensionless ("./geo.ts" -> "./geo")
//   Scripts/lens/       ports/lens (the Specs adapters) and lens/component/OriTour.ts (the component)
//   Content/<tour>/     tour.json, map.json, live.json (the same-day switch), caption cues and narration audio
//   Content/config/     specs-sites.json (Custom Location IDs, empty until someone scans the park)
//   Figures/            each figure the tour uses, as a plain glb (meshopt compression and
//                       quantization removed: Lens Studio's importer is not known to read them)
//   ori-lens.json       what to type into OriTour's inputs: text paths, track paths, figure ids
//   README.md           the setup steps (also in docs/GLASSES_PORT.md)
//
// Nothing here needs Lens Studio; the result has never been opened in it.
// --mp3 converts narration to MP3 with ffmpeg, in case Lens Studio refuses .m4a.

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const valueOf = (flag, dflt) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : dflt);
const out = valueOf("--out", join(root, "build", "lens", "ORI"));
const tourId = valueOf("--tour", "falls-park").replace(/[^\w-]/g, "");
const withFigures = !args.includes("--no-figures");
const mp3 = args.includes("--mp3");

/** Make every relative TS import extensionless and re-point the repo layout at the export layout. */
export function rewriteImports(src, from) {
  return src.replace(/(from\s+|import\s+|import\()(["'])(\.{1,2}\/[^"']+?)\.ts\2/g, (_m, lead, q, spec) => {
    let p = spec;
    // repo layout -> export layout
    if (from === "lens") p = p.replace("../../src/core/", "../core/");
    if (from === "lens/component") p = p.replace("../../../src/core/", "../../core/");
    return `${lead}${q}${p}${q}`;
  });
}

function copyTs(srcDir, dstDir, kind, skip = () => false) {
  mkdirSync(dstDir, { recursive: true });
  for (const name of readdirSync(srcDir)) {
    if (!name.endsWith(".ts") || name.endsWith(".d.ts") || skip(name)) continue;
    const text = readFileSync(join(srcDir, name), "utf8");
    writeFileSync(join(dstDir, name), rewriteImports(text, kind));
  }
}

async function plainGlb(src, dst) {
  const { NodeIO } = await import("@gltf-transform/core");
  const { ALL_EXTENSIONS } = await import("@gltf-transform/extensions");
  const { dequantize } = await import("@gltf-transform/functions");
  const { MeshoptDecoder } = await import("meshoptimizer");
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const doc = await io.read(src);
  for (const ext of doc.getRoot().listExtensionsUsed())
    if (ext.extensionName === "EXT_meshopt_compression" || ext.extensionName === "KHR_mesh_quantization") ext.dispose();
  await doc.transform(dequantize());
  await io.write(dst, doc);
}

async function main() {
  if (existsSync(out)) rmSync(out, { recursive: true });
  const S = join(out, "Scripts");
  copyTs(join(root, "src", "core"), join(S, "core"), "core");
  copyTs(join(root, "ports", "lens"), join(S, "lens"), "lens");
  copyTs(join(root, "ports", "lens", "component"), join(S, "lens", "component"), "lens/component");

  // content: the package as the tour reads it, under the same paths
  const pkg = join(root, "content", tourId);
  const base = `content/${tourId}/`;
  const C = join(out, "Content");
  const tour = JSON.parse(readFileSync(join(pkg, "tour.json"), "utf8"));
  const textPaths = [`${base}tour.json`, `${base}map.json`];
  const trackPaths = [];
  mkdirSync(join(C, tourId, "audio"), { recursive: true });
  copyFileSync(join(pkg, "tour.json"), join(C, tourId, "tour.json"));
  copyFileSync(join(pkg, "map.json"), join(C, tourId, "map.json"));
  // the same-day switch, bundled as the fallback for a pair with no signal and no memory of one
  if (existsSync(join(pkg, "live.json"))) {
    copyFileSync(join(pkg, "live.json"), join(C, tourId, "live.json"));
    textPaths.push(`${base}live.json`);
  }
  for (const s of tour.stops) {
    const n = s.narration;
    // a held narration (the Dakota stop, pending THPO review) never plays on any device,
    // so its draft words and audio are not put in the Lens at all
    if (n.held) continue;
    if (n.cues) {
      copyFileSync(join(pkg, n.cues), join(C, tourId, n.cues));
      textPaths.push(base + n.cues);
    }
    if (n.audio) {
      const dst = join(C, tourId, n.audio);
      if (mp3) {
        const r = spawnSync("ffmpeg", [
          "-y",
          "-loglevel",
          "error",
          "-i",
          join(pkg, n.audio),
          dst.replace(/\.\w+$/, ".mp3"),
        ]);
        if (r.status !== 0) throw new Error(`ffmpeg failed on ${n.audio}`);
      } else copyFileSync(join(pkg, n.audio), dst);
      trackPaths.push(base + n.audio); // the PATH stays the package's; the asset under it may be the mp3
    }
  }
  mkdirSync(join(C, "config"), { recursive: true });
  copyFileSync(join(root, "config", "specs-sites.json"), join(C, "config", "specs-sites.json"));
  textPaths.push("config/specs-sites.json");

  // figures: the ones this tour's stops use
  const { FIGURES } = await import("../src/core/figures.ts");
  const used = [...new Set(tour.stops.filter((s) => s.figure).map((s) => s.figure.model))];
  const figures = [];
  mkdirSync(join(out, "Figures"), { recursive: true });
  for (const id of used) {
    const f = FIGURES.find((x) => x.id === id);
    if (!f) throw new Error(`figure ${id} is not in the catalogue`);
    const dst = join(out, "Figures", `${id}.glb`);
    if (withFigures) await plainGlb(join(root, f.file.glb), dst);
    figures.push({
      id,
      file: relative(out, dst),
      heightM: f.heightM,
      frontYawDeg: f.file.frontYawDeg ?? 0,
      // the coat the web port grows (glasses-safe colours); a Lens shell-fur material would use the same numbers
      fur: f.file.fur ?? null,
      // clip names the AnimationPlayer must use (as in the glb), or null
      idleClip: f.file.idleClip ?? null,
      walkClip: f.file.walk?.clip ?? null,
      credit: f.credit,
    });
  }

  const manifest = {
    schema: "ori.lens-export/1",
    tour: tourId,
    tourBase: base,
    note: "Inputs for the OriTour component, in order. textFiles[i] is the Text asset made from Content/<textPaths[i] without the leading 'content/' or 'config/'>; tracks[i] likewise for trackPaths. Written without Lens Studio: see README.md.",
    textPaths,
    trackPaths,
    figureIds: figures.map((f) => f.id),
    figures,
  };
  writeFileSync(join(out, "ori-lens.json"), JSON.stringify(manifest, null, 1) + "\n");
  writeFileSync(join(out, "README.md"), readme(manifest));
  console.log(
    `Lens export: ${relative(root, out)} (${textPaths.length} text files, ${trackPaths.length} tracks, ${figures.length} figures)`,
  );
}

function readme(m) {
  return `# ORI tour for Snap Specs (Lens Studio drop-in)

Made by \`node tools/export_lens.mjs\` from the ori_tour repo. **Never opened in
Lens Studio and never run on Specs**: it was written from Snap's documentation
and samples. Expect the first session in Lens Studio to fix names its type
checker reports in \`Scripts/lens/component/OriTour.ts\`.

1. Lens Studio 5.25 or later, a new **Specs** project. Copy this folder into its \`Assets/\`.
2. Import \`Figures/*.glb\`. Make each a prefab at true size: feet at y = 0, front to -z,
   height in metres x 100 (Lens Studio works in centimetres):
${m.figures.map((f) => `   - \`${f.id}\`: ${f.heightM} m tall, front turned ${f.frontYawDeg} degrees. Clips: ${[f.idleClip, f.walkClip].filter(Boolean).join(", ") || "none"}. Credit: ${f.credit}`).join("\n")}
   Give each prefab an **Animation Player** holding its clips under exactly those names (Idle first, Walk
   after it), autoplay off: OriTour starts them and blends the walk into the idle by clip weight.
3. Make a SceneObject "ORI" and add the **OriTour** script component. Fill its inputs:
   - camera: the Specs camera object
   - panel, panelTitle, panelDetail, panelCaption: a small panel with three Text components,
     parented to the camera about 1.2 m out and a little below eye line
   - narration: an AudioComponent
   - textFiles / textPaths: in this order: ${m.textPaths.map((p) => `\`${p}\``).join(", ")}
   - tracks / trackPaths: ${m.trackPaths.map((p) => `\`${p}\``).join(", ")}
   - figurePrefabs / figureIds: ${m.figureIds.map((p) => `\`${p}\``).join(", ")}
   - cardPrefab: a panel with Text children named Kicker, Title, Body, Flag (about 1.4 m wide)
   - locatedAt / locationIds: empty until Falls Park is scanned (Content/config/specs-sites.json)
   - liveUrl: the hosted \`${m.tourBase}live.json\` (the same-day switch), or empty to use the bundled copy;
     needs the Internet Module
   - walkIn: on (the mammoth walks into its spot when first shown)
   - previewStop: \`falls\` (in the Preview only, the wearer starts at that stop facing its landmark;
     walk with the Preview's keys to move on the map)
4. Wire a pinch (an Interaction Kit button, or a pinch on nothing) to \`OriTour.onPinch()\`.
5. Project settings: location (Raw Location module), World Query, Anchors. Pair the Specs app,
   allow location, have internet.
6. Send to Specs and walk the parking-lot test (docs/PORTING.md, "Acceptance for any port").
`;
}

if (process.argv[1] && basename(process.argv[1]) === "export_lens.mjs") await main();
