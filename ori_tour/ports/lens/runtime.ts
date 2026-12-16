// The whole Specs tour, wired: everything OriTour.ts (the Lens component)
// would otherwise do by hand, kept here so the headless simulator
// (test/specs-lens.test.ts) runs exactly the wiring the glasses run.
//
// OriTour.ts gathers the Lens objects (camera, location service, World Query
// session, anchor session, Custom Locations, text panel, audio component,
// bundled files), calls createSpecsTour(), then each frame calls update() and
// draws what it returns. Nothing here touches a Lens global.

import { FIGURES, type FigureInfo } from "../../src/core/figures.ts";
import type { Clock, Storage, TrackingQuality } from "../../src/core/ports.ts";
import { TourSession } from "../../src/core/session.ts";
import type { Pose } from "../../src/core/space.ts";
import { loadTour } from "../../src/core/tour.ts";
import { TourFigures, tourSites } from "../../src/core/tourfigures.ts";
import type { CaptionCue, Tour } from "../../src/core/types.ts";
import { GlassesLoop, type GlassesFrame } from "../../src/core/glassesloop.ts";
import { liveState, OPEN, type LiveState } from "../../src/core/live.ts";
import { LensAudio } from "./audio.ts";
import { toLensUnits } from "./convert.ts";
import { LensDisplay, type LensPanel } from "./display.ts";
import type {
  LensAnchorSession,
  LensAudioComponent,
  LensDataStore,
  LensHitTestSession,
  LensLocatedAt,
  LensLocationService,
  LensQuat,
  LensTransform,
  LensVec3,
} from "./lens.ts";
import { bundledAssets, FrameScheduler, lensClock, lensStorage, seededStorage } from "./platform.ts";
import { FigureMotion, type FigureDraw } from "./motion.ts";
import { PreviewPlace, previewStart, withFloor } from "./simulate.ts";
import { LensHeadingSource, LensLocationSource } from "./sensors.ts";
import { customSeeds, validateSites, type CustomSite } from "./sites.ts";
import { LensWorldTracker } from "./tracker.ts";

/** Where the Custom Location IDs live in the bundle (and in the repo: ori_tour/config/specs-sites.json). */
export const SITES_FILE = "config/specs-sites.json";

export interface SpecsTourDeps {
  /** ms on one clock: `() => getTime() * 1000`. */
  nowMs: () => number;
  /** The package folder inside the bundle, e.g. "content/falls-park/". */
  base: string;
  /** Bundled text files by path (the package's tour.json, map.json, cue files; config/specs-sites.json). */
  files: ReadonlyMap<string, string>;
  /** Bundled narration tracks by package path ("content/falls-park/audio/falls.m4a" -> AudioTrackAsset). */
  tracks: ReadonlyMap<string, unknown>;
  camera: LensTransform;
  location: LensLocationService;
  /** GeoLocation.getNorthAlignedHeading */
  headingOf: (q: LensQuat) => number;
  /** Set true on the first device run if turning right lowers the heading. */
  flipHeading?: boolean;
  hits?: LensHitTestSession;
  anchors?: LensAnchorSession;
  locations?: readonly LensLocatedAt[];
  quality?: () => TrackingQuality;
  store: LensDataStore;
  panel: LensPanel;
  audio: LensAudioComponent;
  /** Custom Location sites by stop id; default: the bundled config/specs-sites.json. */
  sites?: Readonly<Record<string, CustomSite>>;
  /**
   * The same-day switch (src/core/live.ts) as just fetched from the network,
   * or undefined with no signal. Falls back to the last good one this pair
   * saw, then the copy bundled in the Lens. A broken file is ignored.
   */
  live?: unknown;
  /** Figures walk into their spot when first shown (default true). */
  walkIn?: boolean;
  /**
   * Lens Studio's Preview: no GPS, compass or ground there, so the wearer is
   * put at this stop facing its landmark, moves on the map as the Preview
   * camera moves, and stands on a flat floor eyeHeightM below where the camera
   * started. Never set on a device.
   */
  simulate?: { stopId: string; eyeHeightM?: number };
}

/** One frame on Specs: the glasses frame plus each figure as it is drawn (walk-in, clip weights). */
export interface SpecsFrame extends GlassesFrame {
  draws: FigureDraw[];
}

export interface SpecsTour {
  session: TourSession;
  tracker: LensWorldTracker;
  loop: GlassesLoop;
  display: LensDisplay;
  storage: Storage;
  clock: Clock;
  /** The same-day switch in force: closed stops are passed over; a closed tour does not start. */
  live: LiveState;
  /** Start sensors and the tour (after the Lens has started). False: the tour is closed today. */
  start(): Promise<boolean>;
  /** Once per frame: timers, tracking, figures, card, panel. Returns what to draw; null before start or when closed. */
  update(): SpecsFrame | null;
  /** A pinch on nothing in particular: place the figure, or show the scene. */
  select(): Promise<"placed" | "forced" | "nothing">;
  stop(): void;
}

/** Where to put a Lens SceneObject for a core pose (centimetres, same axes). */
export function lensPlacement(pose: Pose): { position: LensVec3; rotation: LensQuat } {
  return { position: toLensUnits(pose.position), rotation: { ...pose.orientation } };
}

/** The figure files a Lens needs, by model id: import each glb into Lens Studio as a prefab with this name. */
export function figurePrefabNames(tour: Tour): Map<string, FigureInfo> {
  const out = new Map<string, FigureInfo>();
  for (const s of tour.stops) {
    const f = s.figure ? FIGURES.find((x) => x.id === s.figure?.model) : undefined;
    if (f) out.set(f.id, f);
  }
  return out;
}

export async function createSpecsTour(d: SpecsTourDeps): Promise<SpecsTour> {
  const clock = lensClock(d.nowMs);
  const scheduler = new FrameScheduler(clock);
  const assets = bundledAssets(d.files);
  const { tour } = await loadTour(d.base, assets);
  const storageKey = `ori-figure-anchor:${tour.id}`;

  let sites = d.sites;
  const sitesFile = d.files.get(SITES_FILE);
  if (!sites && sitesFile) {
    const raw = JSON.parse(sitesFile) as unknown;
    const errs = validateSites(
      raw,
      tour.stops.map((s) => s.id),
    );
    if (errs.length) throw new Error(`specs-sites.json: ${errs.join("; ")}`);
    sites = (raw as { sites: Record<string, CustomSite> }).sites;
  }
  const storage = seededStorage(lensStorage(d.store), customSeeds(storageKey, sites ?? {}));
  const live = specsLive(tour, d.live, storage, d.files.get(`${d.base}live.json`));

  const cueCache = new Map<string, CaptionCue[] | null>();
  const audio = new LensAudio({
    component: d.audio,
    track: (p) => d.tracks.get(p.replace(/^\.\//, "")) ?? null,
    cues: (p) => {
      const key = p.replace(/^\.\//, "");
      if (!cueCache.has(key)) {
        const text = d.files.get(key);
        cueCache.set(key, text ? (JSON.parse(text) as CaptionCue[]) : null);
      }
      return cueCache.get(key) ?? null;
    },
    clock,
    scheduler,
  });
  const display = new LensDisplay(d.panel, clock);
  const session = new TourSession(
    tour,
    { clock, scheduler, audio, display },
    {
      requireFacing: true,
      hasMap: false,
      closed: new Set(live.closed.keys()),
    },
  );
  let floorY: number | null = null;
  const floor = (): number =>
    (floorY ??= d.camera.getWorldPosition().y - toLensUnits({ x: 0, y: d.simulate?.eyeHeightM ?? 1.6, z: 0 }).y);
  const tracker = new LensWorldTracker({
    camera: d.camera,
    clock,
    hits: d.simulate ? withFloor(d.hits, floor) : d.hits,
    anchors: d.anchors,
    locations: d.locations,
    quality: d.quality,
  });
  const figures = new TourFigures(tracker, tourSites(tour), { storage, storageKey, device: "glasses" });
  const loop = new GlassesLoop(session, figures);
  const motion = new FigureMotion(clock, { walkIn: d.walkIn });
  let running = false;

  return {
    session,
    tracker,
    loop,
    display,
    storage,
    clock,
    live,
    async start() {
      if (!live.open) {
        display.notify(live.message ?? "The tour is closed today.");
        return false;
      }
      running = true;
      floor();
      await tracker.start(() => {});
      const simStop = d.simulate ? tour.stops.find((s) => s.id === d.simulate?.stopId) : undefined;
      if (d.simulate && !simStop) throw new Error(`simulate: no stop "${d.simulate.stopId}" in ${tour.id}`);
      if (simStop) {
        const s0 = previewStart(simStop);
        const place = new PreviewPlace(d.camera, clock, scheduler, s0.at, s0.facing);
        await session.start({ location: place.location, heading: place.compass });
      } else
        await session.start({
          location: new LensLocationSource(d.location, clock, scheduler),
          heading: new LensHeadingSource(d.location, d.headingOf, clock, d.flipHeading ?? false),
        });
      return true;
    },
    update() {
      scheduler.tick();
      if (!running) {
        const closed = !live.open ? (live.message ?? "The tour is closed today.") : "";
        display.draw({ title: closed, detail: "", caption: "", arrow: null, visible: closed !== "" });
        return null;
      }
      const f = loop.frame(tracker.frame());
      display.draw(f.hud);
      return { ...f, draws: motion.update(f.figures.stage.figures) };
    },
    select: () => loop.select(),
    stop() {
      tracker.stop();
      session.stop();
    },
  };
}

/**
 * The switch in force on this pair: the network copy if it is good (and kept
 * as the last good one), else the last good one, else the bundled copy, else
 * open. Mirrors the web port (src/web/liveweb.ts).
 */
export function specsLive(tour: Tour, fetched: unknown, storage: Storage, bundled?: string): LiveState {
  const key = `ori.live:${tour.id}`;
  const fresh = fetched === undefined ? null : liveState(tour, fetched);
  if (fresh) {
    storage.set(key, JSON.stringify(fetched));
    return fresh;
  }
  for (const text of [storage.get(key), bundled]) {
    if (!text) continue;
    try {
      const st = liveState(tour, JSON.parse(text) as unknown);
      if (st) return st;
    } catch {
      /* a broken copy is skipped, never read as closed */
    }
  }
  return OPEN;
}
