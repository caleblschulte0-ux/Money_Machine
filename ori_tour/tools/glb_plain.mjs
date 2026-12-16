// Decode a figure's meshopt glb to plain glTF (no meshopt, no quantization), so
// Blender's importer can read it: node tools/glb_plain.mjs <in.glb> <out.glb>
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dequantize } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";

const [src, dst] = process.argv.slice(2);
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const doc = await io.read(src);
await doc.transform(dequantize());
for (const e of doc.getRoot().listExtensionsUsed())
  if (["EXT_meshopt_compression", "KHR_mesh_quantization"].includes(e.extensionName)) e.dispose();
await io.write(dst, doc);
