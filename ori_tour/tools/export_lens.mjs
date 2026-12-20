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
//   SETUP_WITH_CLAD.md  the same steps as one brief for a Claude Code session
//                       driving Lens Studio through Snap's CLAD plugin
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
  writeFileSync(join(out, "SETUP_WITH_CLAD.md"), cladBrief(manifest));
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

// One brief a Claude Code session on the PC can follow end to end, with Snap's
// CLAD plugin driving Lens Studio's MCP server. It restates README.md as tasks
// with a check after each, so nothing has to be worked out on the day.
function cladBrief(m) {
  return `# Build and record the ORI Lens with Claude Code (CLAD)

For a Claude Code session on the PC that has Lens Studio 5.25+ installed. Do the
steps in order; each ends with a check. Stop and report at the first check that
fails, with the exact error text. Spend nothing, sign up for nothing, publish nothing.

## 0. Connect Claude Code to Lens Studio

1. Open Lens Studio, make a new project from the **Specs** template, save it as
   \`ORI-Specs\` next to this folder.
2. In Lens Studio, turn on the MCP server (Developer Mode / AI settings).
3. In Claude Code:
   \`/plugin marketplace add https://github.com/lens-studio-devs/ls-extensions.git\` then
   \`/plugin install ls-clad@ls-extensions\`, and restart Claude Code in the project folder.
   Docs: https://docs.lensstudio.com/build-with-ai/clad/set-up/developer-mode-with-claude-code

Check: a CLAD tool can list the scene's objects.

## 1. Bring the files in

Copy this whole folder into the project's \`Assets/\`. Import \`Figures/*.glb\`.

Check: the Asset Browser shows \`Scripts/lens/component/OriTour.ts\` and ${m.figureIds.length} figure models, and the
Logger has no TypeScript errors. If it has some, fix them in \`Scripts/\` (they are Lens Studio
API names the code guessed from the docs) and write down each fix for the repo.

## 2. Figures

${m.figures.map((f) => `- \`${f.id}\`: prefab at ${f.heightM} m (${Math.round(f.heightM * 100)} cm), feet at y = 0, turned ${f.frontYawDeg} degrees so its front faces -z. Animation Player with ${[f.idleClip, f.walkClip].filter(Boolean).join(" then ") || "no clips"}, autoplay off.`).join("\n")}

Check: each prefab dropped at the origin stands on the grid at the right height, facing the camera.

## 3. The ORI object

Make a SceneObject \`ORI\` with the **OriTour** component and fill its inputs exactly as README.md
step 3 says (text files and tracks in the listed order; liveUrl empty; walkIn on;
previewStop \`falls\`). Make the panel and card prefab as described there. Wire a pinch to
\`OriTour.onPinch()\`. Turn on location, World Query and Anchors in project settings.

Check: the Preview starts without errors and the panel shows the falls stop's title.

## 4. Watch it in the Preview

In the Preview the wearer starts at the falls stop facing the falls (previewStop). Expect:
the narration starts, the woolly mammoth walks in about 9 m ahead and settles into its idle,
a scene card can be opened with a pinch. Walk with the Preview's keys and turn: the mammoth
must stay put in the world.

Check: all of that is seen. Screenshot each moment into \`../video/\`.

## 5. Record about 30 seconds

Record the Preview window (Windows: Win+Alt+R starts and stops a Game Bar recording of the
focused window; it lands in Videos\\Captures). Show: the start, the walk-in, a slow walk around
the mammoth, a pinch on the card. Move the file to \`../video/ori-specs-preview.mp4\`.

Check: the file plays and is 20 to 40 seconds long.

## 6. Hand back

Report: the video path, every fix made in step 1 (file, line, old, new), anything that did not
work. Do not push to GitHub from the PC; the cloud session folds the fixes into the repo.
`;
}

if (process.argv[1] && basename(process.argv[1]) === "export_lens.mjs") await main();
