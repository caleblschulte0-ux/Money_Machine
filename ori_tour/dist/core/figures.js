// The figures a visitor can place, by id. Sizes are true scale: the point of
// a world-locked figure is walking around something the size it really is.
//
// Each figure has a real 3D model (glTF, meshopt-compressed, for any device
// with a glTF loader; USDZ for Apple's AR Quick Look), made from openly
// licensed sources recorded here and in ori_tour/CREDITS.md, plus a stand-in
// drawn in code (src/web/figures3d.ts) that a browser shows if the model
// fails to load. A figure makes no claim about any real person or place.
/** How far a figure walks in when it is placed, in its own heights. */
export const ARRIVE_HEIGHTS = 1;
/** Seconds the walk blends into the idle. */
export const ARRIVE_BLEND_S = 0.6;
/**
 * Where a placed figure is, `t` seconds after it was placed: how far behind
 * its spot (metres, along its own back) and whether it is still walking. It
 * walks straight forward and stops ON the spot the tracker anchored, so the
 * world-locked position is never changed, only approached.
 */
export function arrivalWalk(info, scale, t) {
    const w = info.file.walk;
    if (!w || w.heightsPerS <= 0)
        return { backM: 0, walking: false };
    const height = info.heightM * scale;
    const dist = ARRIVE_HEIGHTS * height;
    const speed = w.heightsPerS * height;
    const left = dist - Math.max(0, t) * speed;
    return left > 0 ? { backM: left, walking: true } : { backM: 0, walking: false };
}
export const FIGURES = [
    {
        id: "woolly-mammoth",
        name: "woolly mammoth",
        model: "woolly-mammoth",
        standIn: "mammoth",
        // The only openly licensed fleshed mammoth we found (CREDITS.md) is titled
        // a baby by its author but has adult proportions and tusks; shown here at
        // an adult woolly mammoth's shoulder height, about 3 m. Said in the credit.
        heightM: 3.0,
        footprintM: 2.3,
        yawDeg: 90,
        credit: 'Woolly mammoth, a life restoration: "3D High-poly Baby Woolly Mammoth" by SDPM Esare, CC BY 4.0, rigged and animated by the Prehistoric Animal Museum project (github.com/s010s/prehistoric-animal-museum), CC BY 4.0; shown by ORI at adult size (about 3 m at the shoulder), with a coat of fur, an idle and a walk added by ORI.',
        licence: "CC BY 4.0",
        sourceUrl: "https://sketchfab.com/3d-models/3d-high-poly-baby-woolly-mammoth-fce1c86ccedf47a5b9627098be6719d5",
        file: {
            glb: "assets/figures/mammoth-calf.glb",
            usdz: "assets/figures/woolly-mammoth.usdz",
            frontYawDeg: -90, // the model faces -x (checked: tools/build_figures.mjs --views)
            tint: null,
            idleClip: "Idle",
            // ORI's in-place walk (tools/rig_mammoth.py, 2 s a stride). Measured by tools/walkcheck.html
            // (2026-12-16): a planted foot travels back at 0.45-0.47 m/s on three legs at 3 m tall
            // (front right reads 0.71 over a short stance), so 0.15 heights/s = 0.45 m/s keeps them planted
            walk: { clip: "Walk", heightsPerS: 0.15 },
            splat: null,
            // a coat up to 12 cm deep: woolly mammoth underwool was up to about 8 cm, under far longer guard hair; colours are an art choice
            fur: {
                lengthM: 0.12,
                shells: 16,
                strands: 700,
                // lifted from 0x241a13 / 0x7c6550 (2026-12-16): see-through glasses cannot draw
                // dark, so a near-black root read as a hole; a mid brown with sunlit tips reads
                // on glasses and still reads as a dark-brown coat on a phone in daylight
                rootColor: 0x5a4330,
                tipColor: 0xa88e72,
                bareAbove: 0.15,
                bareBelow: 0.026,
            },
        },
        budgetBytes: { glb: 1_300_000, usdz: 11_000_000 },
    },
    {
        id: "mammoth",
        name: "mammoth skeleton",
        model: "mammoth",
        standIn: "mammoth",
        // the specimen's own measured size: 3.44 m tall, 5.08 m long (Smithsonian scan, units in metres)
        heightM: 3.44,
        footprintM: 2.6,
        yawDeg: 90,
        credit: 'Woolly mammoth skeleton, "Mammuthus primigenius (Blumbach)", USNM V23792: 3D scan by the Smithsonian Institution, National Museum of Natural History. Public domain (CC0).',
        licence: "CC0 1.0",
        sourceUrl: "https://3d.si.edu/object/3d/mammuthus-primigenius-blumbach:341c96cd-f967-4540-8ed1-d3fc56d31f12",
        file: {
            glb: "assets/figures/mammoth-skeleton.glb",
            usdz: "assets/figures/mammoth-skeleton.usdz",
            frontYawDeg: 180, // the scan faces +z (checked: tools/build_figures.mjs --views)
            tint: 0xd9ccb0,
            idleClip: null,
            walk: null,
            splat: null,
            fur: null,
        },
        budgetBytes: { glb: 2_000_000, usdz: 5_600_000 },
    },
    {
        id: "mammoth-calf",
        name: "mammoth calf",
        model: "mammoth-calf",
        standIn: "mammoth",
        // the model as published: about 2 m long and 1.28 m tall, calf proportions
        heightM: 1.28,
        footprintM: 1.0,
        yawDeg: 90,
        credit: '"3D High-poly Baby Woolly Mammoth" by SDPM Esare, CC BY 4.0; rigged and animated by the Prehistoric Animal Museum project (github.com/s010s/prehistoric-animal-museum), CC BY 4.0; idle and walk by ORI. A life restoration, not a specimen.',
        licence: "CC BY 4.0",
        sourceUrl: "https://sketchfab.com/3d-models/3d-high-poly-baby-woolly-mammoth-fce1c86ccedf47a5b9627098be6719d5",
        file: {
            glb: "assets/figures/mammoth-calf.glb",
            usdz: "assets/figures/mammoth-calf.usdz",
            frontYawDeg: -90, // the model faces -x (checked: tools/build_figures.mjs --views)
            tint: null,
            idleClip: "Idle",
            walk: { clip: "Walk", heightsPerS: 0.15 },
            splat: null,
            fur: null,
        },
        budgetBytes: { glb: 1_300_000, usdz: 4_600_000 },
    },
    {
        id: "settler",
        name: "settler",
        model: "settler",
        standIn: "settler",
        heightM: 1.75,
        footprintM: 0.4,
        yawDeg: 0,
        credit: 'Stylized frontier figure ("Cowboy_Male") from the "Ultimate Animated Character Pack" by Quaternius, CC0. Represents no real person; not a period-accurate costume.',
        licence: "CC0 1.0",
        sourceUrl: "https://quaternius.com/packs/ultimatedanimatedcharacter.html",
        file: {
            glb: "assets/figures/settler.glb",
            usdz: "assets/figures/settler.usdz",
            frontYawDeg: 180, // the model faces +z (checked: tools/build_figures.mjs --views)
            tint: null,
            idleClip: "Idle",
            walk: null,
            splat: null,
            fur: null,
        },
        budgetBytes: { glb: 400_000, usdz: 450_000 },
    },
    {
        id: "woolly-mammoth-splat",
        name: "mammoth (splat test)",
        model: "woolly-mammoth-splat",
        standIn: "mammoth",
        heightM: 3.0,
        footprintM: 2.3,
        yawDeg: 90,
        credit: 'Splat TEST made by ORI from the woolly mammoth model ("3D High-poly Baby Woolly Mammoth" by SDPM Esare, CC BY 4.0; rigged by the Prehistoric Animal Museum project, CC BY 4.0), to try the photo-real splat renderer before a real capture exists. Not a capture.',
        licence: "CC BY 4.0",
        sourceUrl: "https://sketchfab.com/3d-models/3d-high-poly-baby-woolly-mammoth-fce1c86ccedf47a5b9627098be6719d5",
        file: {
            glb: "assets/figures/mammoth-calf.glb",
            usdz: "assets/figures/woolly-mammoth.usdz",
            frontYawDeg: -90,
            tint: null,
            idleClip: "Idle",
            walk: null,
            splat: { file: "assets/figures/woolly-mammoth-test.splat", madeFrom: "model", frontYawDeg: -90 },
            fur: null,
        },
        budgetBytes: { glb: 1_300_000, usdz: 11_000_000, splat: 4_000_000 },
    },
];
export const figureById = (id) => FIGURES.find((f) => f.id === id);
