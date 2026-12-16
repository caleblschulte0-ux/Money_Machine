// The tour on AR glasses that have a WebXR browser (glasses-ar.html):
//   Snap Specs (2026)  its browser runs WebXR: AR module, hit test, hand input,
//                      session-only anchors; no DOM overlay, plane detection,
//                      depth or light estimation (Snap's WebXR page, Dec 2026)
//   Android XR glasses Chrome on Android XR (XREAL Aura): AR module, hit test,
//                      anchors, depth, light estimation, hand input
//   an Android phone   for checking this page without glasses (Chrome, ARCore)
//
// The same core runs as on the phone page (TourSession, TourFigures,
// SceneCards) through the shared glasses frame loop (core/glassesloop.ts);
// what changes on glasses is only the drawing: the guide line and captions go
// on a small panel in the scene (hud3d.ts), a pinch is the tap, antialiasing
// is off (Snap: it can stop an experience on memory), and the figure wears a
// light coat (?fur=lite: a few shells of the glasses-safe colours, not the
// phone's sixteen; ?fur=off for none, ?fur=on for the full coat) and no splat.
// A figure with a walk clip walks into its spot when it is put down.
//
// Nothing here has run on a pair of Specs or Android XR glasses. The open
// questions are in docs/GLASSES_PORT.md: whether Specs' browser gives a web
// page GPS and a compass at all, and how the figures look on an additive
// display.

import * as THREE from "three";

import { FIGURES, figureById, type FigureInfo } from "../core/figures.ts";
import { compassWord, distance } from "../core/geo.ts";
import { GlassesLoop } from "../core/glassesloop.ts";
import type { Display } from "../core/ports.ts";
import { relocate } from "../core/relocate.ts";
import { TourSession } from "../core/session.ts";
import { loadTour } from "../core/tour.ts";
import { TourFigures, tourSites, type FigureSite } from "../core/tourfigures.ts";
import type { Tour } from "../core/types.ts";
import type { FigureView } from "../core/anchoring.ts";
import type { ViewModel } from "../core/view.ts";
import { WebAudio } from "./audio.ts";
import { CardLayer } from "./card3d.ts";
import { contactShadow, loadFigure, stepArrival, type LoadedFigure } from "./figures3d.ts";
import { HudPanel } from "./hud3d.ts";
import { browserStorage, fetchAssets, intervalScheduler, wallClock } from "./platform.ts";
import { AccelerometerSource, CompassSource, GeolocationSource, settleFix } from "./sensors.ts";
import { WebXRTracker, webxrArAvailable } from "./xr.ts";

const params = new URLSearchParams(location.search);
const TOUR_ID = (params.get("tour") ?? "falls-park").replace(/[^\w-]/g, "");
const BASE = `content/${TOUR_ID}/`;

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from glasses-ar.html`);
  return el as T;
};
const say = (text: string): void => {
  $("status").textContent = text;
};

const canvas = $<HTMLCanvasElement>("stage");
// Snap: antialiasing with WebXR layers is the usual cause of "App Stopped: high memory used"
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true });
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;

/** Lights for a see-through display: bright and even (dark reads as clear glass). */
function lights(scene: THREE.Scene): void {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8070, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(3, 8, 2);
  scene.add(sun);
}

/** The figures of the stage in the scene. */
interface WalkIn {
  info: FigureInfo;
  scale: number;
  loaded: LoadedFigure;
  born: number;
  walking: boolean;
}

class Figures {
  private readonly nodes = new Map<
    string,
    { holder: THREE.Group; mixer: THREE.AnimationMixer | null; walkIn: WalkIn | null }
  >();
  private last = performance.now();
  private readonly scene: THREE.Scene;
  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  draw(views: readonly FigureView[]): void {
    const seen = new Set<string>();
    for (const f of views) {
      seen.add(f.id);
      let n = this.nodes.get(f.id);
      if (!n) {
        const holder = new THREE.Group();
        const entry = { holder, mixer: null as THREE.AnimationMixer | null, walkIn: null as WalkIn | null };
        const info = figureById(f.model);
        if (info) {
          const r = info.footprintM * f.scale;
          holder.add(contactShadow(r * 0.6, r));
          void loadFigure(info, f.scale).then((l) => {
            holder.add(l.node);
            entry.mixer = l.mixer;
            // each time a figure is put down it walks into its spot, as on the phone (?walkin=off)
            if (l.actions?.walk && params.get("walkin") !== "off")
              entry.walkIn = { info, scale: f.scale, loaded: l, born: performance.now(), walking: false };
          });
        }
        this.scene.add(holder);
        this.nodes.set(f.id, entry);
        n = entry;
      }
      n.holder.visible = f.visible;
      n.holder.position.set(f.pose.position.x, f.pose.position.y, f.pose.position.z);
      const q = f.pose.orientation;
      n.holder.quaternion.set(q.x, q.y, q.z, q.w);
    }
    for (const [id, n] of this.nodes)
      if (!seen.has(id)) {
        this.scene.remove(n.holder);
        this.nodes.delete(id);
      }
    const now = performance.now();
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    for (const n of this.nodes.values()) {
      const w = n.walkIn;
      if (w) {
        w.walking = stepArrival(w.info, w.scale, w.loaded, w.born, now, w.walking);
        if (!w.walking && now - w.born > 1000) n.walkIn = null;
      }
      n.mixer?.update(dt);
    }
  }

  clear(): void {
    for (const n of this.nodes.values()) this.scene.remove(n.holder);
    this.nodes.clear();
  }
}

/** The session's Display: the panel is drawn from the loop each frame, so this only keeps notices. */
class NoticeDisplay implements Display {
  view: ViewModel | null = null;
  notice: { text: string; until: number } | null = null;
  render(v: ViewModel): void {
    this.view = v;
  }
  notify(text: string): void {
    this.notice = { text, until: performance.now() + 4000 };
    say(text);
  }
}

type Mode = "here" | "park" | "try";

async function begin(mode: Mode): Promise<void> {
  if (!(await webxrArAvailable())) {
    say("This browser cannot start WebXR AR. On Specs, open this page in the Specs browser; on Android XR, in Chrome.");
    return;
  }
  // the compass permission prompt must be the first await after the tap (iOS rule; harmless elsewhere)
  const compass = new CompassSource();
  const permission = await compass.request();
  const display = new NoticeDisplay();
  if (permission) display.notify(permission);
  const audio = new WebAudio(fetchAssets);
  audio.unlock();

  let tour: Tour;
  try {
    tour = (await loadTour(BASE, fetchAssets)).tour;
  } catch (e) {
    say(`The tour package did not load (${e instanceof Error ? e.message : String(e)}).`);
    return;
  }

  let sites: FigureSite[] = tourSites(tour);
  if (mode === "here") {
    say("Finding where you are. Stand still for a few seconds.");
    let facing: number | null = null;
    const stopCompass = compass.start((h) => (facing = h));
    const here = await settleFix((t) => say(t));
    stopCompass();
    if (!here) {
      say("No location from this browser. On Specs: pair the Specs app, allow location, and try again.");
      return;
    }
    const moved = relocate(tour, here, { facingDeg: facing });
    tour = moved.tour;
    sites = tourSites(tour);
    const first = tour.stops[0];
    say(
      `${tour.stops.length} stops around you, scaled to ${Math.round(moved.scale * 100)}%.` +
        (first
          ? ` Stop 1 is ${Math.round(distance(here, first.position))} m ${facing == null ? "away" : compassWord(facing)}.`
          : ""),
    );
  }

  const session = new TourSession(
    tour,
    { clock: wallClock, scheduler: intervalScheduler, audio, display },
    { hasMap: false, requireFacing: true },
  );
  if (mode !== "try")
    await session.start({ location: new GeolocationSource(), heading: compass, motion: new AccelerometerSource() });

  const scene = new THREE.Scene();
  lights(scene);
  const camera = new THREE.PerspectiveCamera();
  const figuresLayer = new Figures(scene);
  const cards = new CardLayer(scene);
  const hud = new HudPanel(scene);
  const overlay = $("xrOverlay"); // never shown on glasses; the browser may ignore it
  const tracker = new WebXRTracker(renderer, overlay, () => renderer.render(scene, camera));
  renderer.xr.enabled = true;

  const figures = new TourFigures(tracker, mode === "try" ? [] : sites, {
    storage: browserStorage(),
    storageKey: `ori-figure-anchor:${tour.id}`,
    device: "glasses",
    freeSpawn: mode === "try",
  });
  const loop = new GlassesLoop(session, figures);
  const tryModel = params.get("figure") ?? FIGURES.find((f) => f.id === "woolly-mammoth")?.id ?? FIGURES[0]!.id;

  const err = await tracker.start((f) => {
    const out = loop.frame(f);
    figuresLayer.draw(out.figures.stage.figures);
    cards.draw(out.card);
    const head = renderer.xr.getCamera();
    if (mode === "try") {
      const placed = out.figures.stage.figures.length > 0;
      hud.update(
        {
          title: placed ? "Walk around it. Pinch to move it." : out.figures.stage.prompt,
          detail: placed ? "" : `Pinch to place the ${figureById(tryModel)?.name ?? "figure"} where you look.`,
          caption: "",
          arrow: null,
          visible: true,
        },
        head,
      );
    } else {
      const notice = display.notice && performance.now() < display.notice.until ? display.notice.text : null;
      hud.update(notice ? { ...out.hud, detail: notice, visible: true } : out.hud, head);
    }
  });
  if (err) {
    renderer.xr.enabled = false;
    say(err);
    session.stop();
    return;
  }
  say("Running. Exit from the palm menu (Specs) or the system menu.");
  tracker.xrSession?.addEventListener("select", () => {
    if (mode === "try") void figures.spawn(tryModel);
    else void loop.select();
  });
  tracker.onEnd = () => {
    renderer.xr.enabled = false;
    figuresLayer.clear();
    cards.clear();
    session.stop();
    say(`Stopped. Granted: ${tracker.features.join(", ") || "unknown"}.`);
  };
}

function main(): void {
  $("here").onclick = () => void begin("here");
  $("park").onclick = () => void begin("park");
  $("try").onclick = () => void begin("try");
  void webxrArAvailable().then((ok) => {
    say(
      ok
        ? "Ready. This browser can start AR."
        : "This browser does not offer WebXR AR. Open the page in the Specs browser, or Chrome on Android XR or an Android phone.",
    );
  });
}

main();
