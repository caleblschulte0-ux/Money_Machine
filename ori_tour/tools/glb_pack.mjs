// Pack a plain glTF written by Blender for the web, as assets/figures/ ships them:
// quantized and meshopt-compressed (EXT_meshopt_compression, KHR_mesh_quantization).
//
//   node tools/glb_pack.mjs <plain.glb> <out.glb> [--images-from <published.glb>]
//
// --images-from puts the published file's own image bytes back (same order), so a
// texture Blender only passed through is not re-encoded (WebP stays WebP).
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { dedup, meshopt, prune, quantize, resample } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

const [src, dst] = process.argv.slice(2);
const from = process.argv.includes("--images-from") ? process.argv[process.argv.indexOf("--images-from") + 1] : null;
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
const doc = await io.read(src);
if (from) {
  const ref = (await io.read(from)).getRoot().listTextures();
  const mine = doc.getRoot().listTextures();
  if (ref.length !== mine.length) throw new Error(`${mine.length} textures, ${from} has ${ref.length}`);
  mine.forEach((t, i) => t.setImage(ref[i].getImage()).setMimeType(ref[i].getMimeType()).setURI(ref[i].getURI()));
  if (ref.some((t) => t.getMimeType() === "image/webp"))
    doc.createExtension(ALL_EXTENSIONS.find((e) => e.EXTENSION_NAME === "EXT_texture_webp"));
}
await doc.transform(resample(), dedup(), prune(), quantize(), meshopt({ encoder: MeshoptEncoder, level: "high" }));
doc.createExtension(EXTMeshoptCompression).setRequired(true);
await io.write(dst, doc);
for (const a of doc.getRoot().listAnimations())
  console.log(`  clip ${a.getName()}: ${a.listChannels().length} channels`);
