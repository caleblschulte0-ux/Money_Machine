// A fake pair of Specs, for running the Lens Studio port headless. It
// implements the slice of the Lens API in ports/lens/lens.ts the way Snap
// documents it, on top of a simple world:
//
//   world     metres, +x east, -z north, +y up, ground at y = 0 (as fakeworld.ts)
//   Lens      CENTIMETRES, and the Lens's own world is turned and shifted from
//             the real one (the glasses start tracking wherever they were
//             switched on), so nothing passes unless the port converts units
//             and never assumes Lens space is north-aligned
//   GPS       the wearer's true position plus a fixed error, once a second
//   compass   the head's true heading plus an error
//   World Query  the ray from the head hits the ground plane; null past range
//   AnchorModule anchors fixed in the world; saved ones survive a "restart"
//             (a new FakeSpecs on the same FakeCloud)
//   Custom Location  a scan origin fixed in the world; found when the wearer
//             is within findRangeM of it
//   AudioComponent   plays a track for its duration on the fake clock
//
// It is a model of the documented behaviour, not of the device: it cannot say
// how well Snap's tracking holds outdoors. That is the device test.

import { geo, world } from "./fakeworld.ts";
import { compose, invert, rotate, vec, yawOf, yawQuat, toDeg, type Pose, type Vec3 } from "../src/core/space.ts";
import { norm } from "../src/core/geo.ts";
import type { LatLon } from "../src/core/types.ts";
import type {
  LensAnchor,
  LensAnchorSession,
  LensAudioComponent,
  LensDataStore,
  LensEvent,
  LensGeoPosition,
  LensHit,
  LensHitTestSession,
  LensLocatedAt,
  LensLocationService,
  LensQuat,
  LensText,
  LensTrackedAnchor,
  LensTransform,
  LensVec3,
} from "../ports/lens/lens.ts";
import type { LensPanel } from "../ports/lens/display.ts";

const CM = 100;

type FakeText = LensText & { on: boolean; name: string };
const EYE = 1.6;

const toCm = (v: Vec3): LensVec3 => ({ x: v.x * CM, y: v.y * CM, z: v.z * CM });
const fromCm = (v: LensVec3): Vec3 => vec(v.x / CM, v.y / CM, v.z / CM);

/** What outlives a restart of the Lens: saved anchors and persistent storage. */
export class FakeCloud {
  readonly saved = new Map<string, Pose>();
  readonly store = new Map<string, string>();
}

class Emitter<T> implements LensEvent<T> {
  private readonly cbs: ((v: T) => void)[] = [];
  add(cb: (v: T) => void): void {
    this.cbs.push(cb);
  }
  emit(v: T): void {
    for (const cb of this.cbs) cb(v);
  }
}

export interface FakeSpecsOptions {
  /** Lens world from real world: where and how the glasses started tracking. */
  lensFromWorld?: Pose;
  gpsErrEastM?: number;
  compassErrDeg?: number;
  accuracyM?: number;
  /** Custom Location scans: id -> scan origin in the real world. */
  scans?: Record<string, Pose>;
  findRangeM?: number;
  /** narration track lengths by path, seconds */
  trackSeconds?: Record<string, number>;
  /** No AnchorModule (to test the tracking-only fallback). */
  noAnchors?: boolean;
}

export class FakeSpecs {
  t = 0;
  /** the wearer's head, real world */
  head: Pose = { position: vec(0, EYE, 0), orientation: yawQuat(0) };
  readonly lensFromWorld: Pose;
  readonly cloud: FakeCloud;
  readonly o: Required<Omit<FakeSpecsOptions, "lensFromWorld" | "noAnchors">> & { noAnchors: boolean };
  /** anchors alive in this session: id -> real-world pose */
  readonly live = new Map<string, Pose>();
  readonly panelLog: string[] = [];
  readonly played: string[] = [];
  private nextAnchor = 1;
  private readonly orientation = new Emitter<LensQuat>();
  gpsOn = true;

  constructor(cloud = new FakeCloud(), o: FakeSpecsOptions = {}) {
    this.cloud = cloud;
    this.lensFromWorld = o.lensFromWorld ?? {
      position: vec(3.2, -0.4, -7.5),
      orientation: yawQuat(1.1),
    };
    this.o = {
      gpsErrEastM: o.gpsErrEastM ?? 2,
      compassErrDeg: o.compassErrDeg ?? 3,
      accuracyM: o.accuracyM ?? 5,
      scans: o.scans ?? {},
      findRangeM: o.findRangeM ?? 20,
      trackSeconds: o.trackSeconds ?? {},
      noAnchors: o.noAnchors ?? false,
    };
    this.anchors = this.makeAnchors();
    this.locations = this.makeLocations();
  }

  // ---- the wearer ----

  /** Stand at a real-world ground point, looking toward another, head pitched down `pitchDeg`. */
  stand(at: Vec3, facing: Vec3, pitchDeg = 0): void {
    const yaw = Math.atan2(-(facing.x - at.x), -(facing.z - at.z));
    const p = (-pitchDeg * Math.PI) / 180;
    const pitchQ = { x: Math.sin(p / 2), y: 0, z: 0, w: Math.cos(p / 2) };
    const yq = yawQuat(yaw);
    // yaw then pitch about the head's own x
    const q = {
      x: yq.w * pitchQ.x + yq.x * pitchQ.w + yq.y * pitchQ.z - yq.z * pitchQ.y,
      y: yq.w * pitchQ.y - yq.x * pitchQ.z + yq.y * pitchQ.w + yq.z * pitchQ.x,
      z: yq.w * pitchQ.z + yq.x * pitchQ.y - yq.y * pitchQ.x + yq.z * pitchQ.w,
      w: yq.w * pitchQ.w - yq.x * pitchQ.x - yq.y * pitchQ.y - yq.z * pitchQ.z,
    };
    this.head = { position: vec(at.x, EYE, at.z), orientation: q };
  }

  /** True compass heading of the head. */
  heading(): number {
    return norm(-toDeg(yawOf(this.head.orientation)));
  }

  /** Advance the clock and send the compass reading (the Lens does this every frame). */
  advance(ms: number): void {
    this.t += ms;
    this.orientation.emit({ ...this.head.orientation });
  }

  // ---- what the port is handed ----

  nowMs = (): number => this.t;

  readonly camera: LensTransform = {
    getWorldPosition: () => toCm(compose(this.lensFromWorld, this.head).position),
    getWorldRotation: () => compose(this.lensFromWorld, this.head).orientation,
  };

  readonly location: LensLocationService = {
    getCurrentPosition: (ok: (p: LensGeoPosition) => void, err: (m: string) => void) => {
      if (!this.gpsOn) return err("no fix");
      const w = this.head.position;
      const p: LatLon = geo(vec(w.x + this.o.gpsErrEastM, 0, w.z));
      ok({ latitude: p.lat, longitude: p.lon, horizontalAccuracy: this.o.accuracyM, locationSource: "FUSED_LOCATION" });
    },
    onNorthAlignedOrientationUpdate: this.orientation,
  };

  /** GeoLocation.getNorthAlignedHeading, faked: the real-world orientation's heading plus compass error. */
  headingOf = (q: LensQuat): number => norm(-toDeg(yawOf(q)) + this.o.compassErrDeg);

  readonly hits: LensHitTestSession = {
    hitTest: (from: LensVec3, to: LensVec3, cb: (h: LensHit | null) => void) => {
      const back = invert(this.lensFromWorld);
      const a = compose(back, { position: fromCm(from), orientation: yawQuat(0) }).position;
      const b = compose(back, { position: fromCm(to), orientation: yawQuat(0) }).position;
      if (a.y <= 0 || b.y >= 0) return cb(null); // ray never reaches the ground
      const k = a.y / (a.y - b.y);
      const hit = vec(a.x + (b.x - a.x) * k, 0, a.z + (b.z - a.z) * k);
      const inLens = compose(this.lensFromWorld, { position: hit, orientation: yawQuat(0) }).position;
      const up = rotate(this.lensFromWorld.orientation, vec(0, 1, 0));
      cb({ position: toCm(inLens), normal: up });
    },
  };

  readonly anchors: LensAnchorSession | undefined;
  readonly locations: LensLocatedAt[];

  private makeAnchors(): LensAnchorSession | undefined {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    const session: LensAnchorSession = {
      createWorldAnchor(position: LensVec3, rotation: LensQuat): Promise<LensAnchor> {
        const inWorld = compose(invert(self.lensFromWorld), { position: fromCm(position), orientation: rotation });
        const id = `anchor-${self.nextAnchor++}-${Math.round(self.t)}`;
        self.live.set(id, inWorld);
        return Promise.resolve({ id });
      },
      saveAnchor(anchor: LensAnchor): Promise<void> {
        const w = self.live.get(anchor.id);
        if (!w) return Promise.reject(new Error("unknown anchor"));
        self.cloud.saved.set(anchor.id, w);
        return Promise.resolve();
      },
      resolveAnchor(id: string): Promise<LensAnchor> {
        const w = self.cloud.saved.get(id);
        if (!w) return Promise.reject(new Error("unknown id"));
        self.live.set(id, w);
        return Promise.resolve({ id });
      },
      deleteAnchor(anchor: LensAnchor): void {
        self.live.delete(anchor.id);
        self.cloud.saved.delete(anchor.id);
      },
      track(anchor: LensAnchor): LensTrackedAnchor {
        let gone = false;
        return {
          transform: {
            getWorldPosition: () => toCm(compose(self.lensFromWorld, self.live.get(anchor.id)!).position),
            getWorldRotation: () => compose(self.lensFromWorld, self.live.get(anchor.id)!).orientation,
          },
          state: () => (!gone && self.live.has(anchor.id) ? "tracking" : "lost"),
          destroy: () => {
            gone = true;
          },
        };
      },
    };
    return this.o.noAnchors ? undefined : session;
  }

  private makeLocations(): LensLocatedAt[] {
    return Object.entries(this.o.scans).map(([locationId, origin]) => ({
      locationId,
      found: () => {
        const h = this.head.position;
        return Math.hypot(h.x - origin.position.x, h.z - origin.position.z) <= this.o.findRangeM;
      },
      transform: {
        getWorldPosition: () => toCm(compose(this.lensFromWorld, origin).position),
        getWorldRotation: () => compose(this.lensFromWorld, origin).orientation,
      },
    }));
  }

  readonly store: LensDataStore = {
    getString: (k) => this.cloud.store.get(k) ?? "",
    putString: (k, v) => void this.cloud.store.set(k, v),
    has: (k) => this.cloud.store.has(k),
    remove: (k) => void this.cloud.store.delete(k),
  };

  readonly panel: LensPanel & { title: FakeText; detail: FakeText; caption: FakeText; shown: boolean } = (() => {
    const text = (name: string): FakeText => ({
      text: "",
      on: false,
      setEnabled(on: boolean) {
        this.on = on;
      },
      name,
    });
    const p = {
      title: text("title"),
      detail: text("detail"),
      caption: text("caption"),
      shown: false,
      setEnabled: (on: boolean) => {
        p.shown = on;
      },
    };
    return p;
  })();

  readonly audio: LensAudioComponent & { startedAt: number | null } = (() => {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    const a = {
      audioTrack: null as unknown,
      startedAt: null as number | null,
      play(_loops: number) {
        a.startedAt = self.t;
        self.played.push(String(a.audioTrack));
      },
      stop(_fade: boolean) {
        a.startedAt = null;
      },
      isPlaying(): boolean {
        if (a.startedAt == null) return false;
        const len = self.o.trackSeconds[String(a.audioTrack)] ?? 10;
        return (self.t - a.startedAt) / 1000 < len;
      },
      get position(): number {
        return a.startedAt == null ? 0 : (self.t - a.startedAt) / 1000;
      },
    };
    return a;
  })();

  /** Where a pose the port reported (core metres, Lens space) is in the real world. */
  inWorld(pose: Pose): Vec3 {
    return compose(invert(this.lensFromWorld), pose).position;
  }
}

export { world, geo };
