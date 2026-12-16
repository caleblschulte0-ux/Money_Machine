// WorldTracker on Specs (Lens Studio): what keeps a mammoth in one spot.
//
//   viewer  the camera's world transform (the wearer's head)
//   aim     World Query hit test along where the head looks (Snap: results
//           arrive at a low rate and are null off the depth map: a stale hit
//           is dropped, never reused)
//   anchors AnchorModule world anchors (Lens Studio 5.25+): create, save
//           (persist), resolve (restore), each followed by an AnchorComponent
//           on its own SceneObject; plus Custom Location "anchors" (sites.ts)
//
// Everything is converted to the core's metres at the boundary (convert.ts).
// OriTour.ts calls frame() once per Lens frame, after the camera moved and
// before anything is drawn.

import type { Clock, TrackedFrame, TrackingQuality, WorldTracker } from "../../src/core/ports.ts";
import { compose, rotate, toRad, vec, yawOf, yawQuat, type Pose } from "../../src/core/space.ts";
import { poseOf, surfaceQuat, toLensUnits, toMetres } from "./convert.ts";
import type {
  LensAnchor,
  LensAnchorSession,
  LensHitTestSession,
  LensLocatedAt,
  LensTrackedAnchor,
  LensTransform,
} from "./lens.ts";
import { parseCustomHandle, type CustomSite } from "./sites.ts";

export interface LensTrackerOptions {
  /** The camera's transform (Specs: the wearer's head). */
  camera: LensTransform;
  clock: Clock;
  /** A started World Query hit-test session; without one there is no aim, so no placement by tap. */
  hits?: LensHitTestSession;
  /** An open AnchorModule session; without one figures are held by tracking alone. */
  anchors?: LensAnchorSession;
  /** The Lens's Custom Locations (LocatedAtComponents), if any. */
  locations?: readonly LensLocatedAt[];
  /** Tracking quality, where the platform reports one (default: normal while the camera has a pose). */
  quality?: () => TrackingQuality;
  /** How long a restore waits for a Custom Location to be recognised, ms. Default 20000. */
  findTimeoutMs?: number;
  /** Hit-test ray, metres from the eyes. Defaults 0.3 to 12. */
  rayFromM?: number;
  rayToM?: number;
  /** Ray pitched this far below where the head looks, degrees: people look at the horizon, figures stand on the ground. Default 20. */
  rayDownDeg?: number;
  /** A hit older than this is no longer "the ground under the aim", ms. Default 600. */
  hitStaleMs?: number;
}

type Entry =
  | { kind: "world"; anchor: LensAnchor; tracked: LensTrackedAnchor }
  | { kind: "custom"; site: CustomSite; loc: LensLocatedAt };

export class LensWorldTracker implements WorldTracker {
  private readonly o: Required<Omit<LensTrackerOptions, "hits" | "anchors" | "quality">> &
    Pick<LensTrackerOptions, "hits" | "anchors" | "quality">;
  private readonly entries = new Map<string, Entry>();
  private finding: { site: CustomSite; loc: LensLocatedAt; since: number; resolve: (id: string | null) => void }[] = [];
  private onFrame: ((f: TrackedFrame) => void) | null = null;
  private hit: { pose: Pose; t: number } | null = null;
  private asking = false;
  private next = 1;

  constructor(o: LensTrackerOptions) {
    this.o = {
      locations: [],
      findTimeoutMs: 20000,
      rayFromM: 0.3,
      rayToM: 12,
      rayDownDeg: 20,
      hitStaleMs: 600,
      ...o,
    };
  }

  get canAnchor(): boolean {
    return this.o.anchors != null;
  }

  start(onFrame: (f: TrackedFrame) => void): Promise<string | null> {
    this.onFrame = onFrame;
    return Promise.resolve(null);
  }

  stop(): void {
    this.onFrame = null;
    for (const p of this.finding.splice(0)) p.resolve(null);
  }

  /** Once per Lens frame (UpdateEvent). Returns the frame it reported. */
  frame(): TrackedFrame {
    const t = this.o.clock.now();
    const viewer = poseOf(this.o.camera);
    const quality = this.o.quality?.() ?? "normal";
    this.askHit(viewer, t);
    const aim = this.hit && t - this.hit.t <= this.o.hitStaleMs ? this.hit.pose : null;

    // restores waiting on a Custom Location
    this.finding = this.finding.filter((f) => {
      if (f.loc.found()) {
        const id = `c${this.next++}`;
        this.entries.set(id, { kind: "custom", site: f.site, loc: f.loc });
        f.resolve(id);
        return false;
      }
      if (t - f.since > this.o.findTimeoutMs) {
        f.resolve(null);
        return false;
      }
      return true;
    });

    const anchors = new Map<string, Pose | null>();
    for (const [id, e] of this.entries) anchors.set(id, this.locate(e));
    const f: TrackedFrame = { t, viewer: quality === "lost" ? null : viewer, quality, aim, anchors };
    this.onFrame?.(f);
    return f;
  }

  async createAnchor(pose: Pose): Promise<string | null> {
    const session = this.o.anchors;
    if (!session) return null;
    try {
      const anchor = await session.createWorldAnchor(toLensUnits(pose.position), pose.orientation);
      const id = `w${this.next++}`;
      this.entries.set(id, { kind: "world", anchor, tracked: session.track(anchor) });
      return id;
    } catch {
      return null;
    }
  }

  deleteAnchor(id: string): void {
    const e = this.entries.get(id);
    this.entries.delete(id);
    if (e?.kind === "world") {
      e.tracked.destroy();
      void Promise.resolve(this.o.anchors?.deleteAnchor(e.anchor)).catch(() => undefined);
    }
  }

  async persistAnchor(id: string): Promise<string | null> {
    const e = this.entries.get(id);
    if (!e) return null;
    if (e.kind === "custom") return null; // already permanent: its handle is a seed, nothing to store
    try {
      await this.o.anchors?.saveAnchor(e.anchor);
      return `anchor:${e.anchor.id}`;
    } catch {
      return null;
    }
  }

  async restoreAnchor(handle: string): Promise<string | null> {
    const site = parseCustomHandle(handle);
    if (site) {
      const loc = this.o.locations.find((l) => l.locationId === site.locationId);
      if (!loc) return null;
      return new Promise((resolve) =>
        this.finding.push({ site, loc, since: this.o.clock.now(), resolve: (id) => resolve(id) }),
      );
    }
    if (!handle.startsWith("anchor:") || !this.o.anchors) return null;
    try {
      const anchor = await this.o.anchors.resolveAnchor(handle.slice("anchor:".length));
      const id = `w${this.next++}`;
      this.entries.set(id, { kind: "world", anchor, tracked: this.o.anchors.track(anchor) });
      return id;
    } catch {
      return null;
    }
  }

  forgetAnchor(handle: string): void {
    // a Custom Location is a published scan, not ours to delete
    if (!handle.startsWith("anchor:") || !this.o.anchors) return;
    const session = this.o.anchors;
    void session
      .resolveAnchor(handle.slice("anchor:".length))
      .then((a) => session.deleteAnchor(a))
      .catch(() => undefined);
  }

  private locate(e: Entry): Pose | null {
    if (e.kind === "world") return e.tracked.state() === "tracking" ? poseOf(e.tracked.transform) : null;
    if (!e.loc.found()) return null;
    const offset: Pose = { position: e.site.at, orientation: yawQuat(toRad(e.site.yawDeg)) };
    return compose(poseOf(e.loc.transform), offset);
  }

  private askHit(viewer: Pose, t: number): void {
    const hits = this.o.hits;
    if (!hits || this.asking) return;
    // where the head looks, pitched down toward the ground
    const yaw = yawOf(viewer.orientation);
    const look = rotate(viewer.orientation, vec(0, 0, -1));
    const flat = Math.hypot(look.x, look.z);
    const pitch = Math.atan2(look.y, flat) - toRad(this.o.rayDownDeg);
    const dir = vec(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    const at = (m: number) =>
      toLensUnits(vec(viewer.position.x + dir.x * m, viewer.position.y + dir.y * m, viewer.position.z + dir.z * m));
    this.asking = true;
    hits.hitTest(at(this.o.rayFromM), at(this.o.rayToM), (hit) => {
      this.asking = false;
      if (!hit) {
        this.hit = null;
        return;
      }
      this.hit = { pose: { position: toMetres(hit.position), orientation: surfaceQuat(hit.normal, yaw) }, t };
    });
  }
}
