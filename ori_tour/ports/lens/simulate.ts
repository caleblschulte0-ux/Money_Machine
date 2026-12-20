// The tour in Lens Studio's Preview (the simulator), where there is no GPS,
// no compass and (Snap: "Preview returns none") no World Query ground.
//
// The wearer is put, in the map, at one stop of the real tour, facing its
// landmark; from then on their position and heading come from the Preview
// camera: walk with the Preview's keys and the map position walks with them,
// turn and the compass turns. A flat floor under the start stands in for the
// ground. Everything else (arrival, facing, stillness, narration, figures,
// scene card) is the real tour logic, so what the simulator shows is what the
// glasses would do at the park. Used only where `simulate` is set (the
// component sets it in the editor); a video from it must say "simulator".

import { offset } from "../../src/core/geo.ts";
import type { Clock, HeadingSource, LocationSource, Scheduler } from "../../src/core/ports.ts";
import { rotate, vec } from "../../src/core/space.ts";
import { targetBearing } from "../../src/core/tour.ts";
import type { LatLon, Stop } from "../../src/core/types.ts";
import { toMetres } from "./convert.ts";
import type { LensHit, LensHitTestSession, LensTransform, LensVec3 } from "./lens.ts";

const DEG = 180 / Math.PI;

/** Yaw of the camera's forward (-z) about +y, radians (0 = facing -z, + = turned left). */
function yawOf(camera: LensTransform): number {
  const q = camera.getWorldRotation();
  const f = rotate({ x: q.x, y: q.y, z: q.z, w: q.w }, vec(0, 0, -1));
  return Math.atan2(-f.x, -f.z);
}

const wrap = (d: number): number => ((d % 360) + 360) % 360;

/**
 * A map position and compass heading made from the Preview camera: at the
 * first reading the wearer stands at `start` facing `startBearing`; moving
 * and turning in the Preview moves and turns them on the map.
 */
export class PreviewPlace {
  private readonly camera: LensTransform;
  private readonly clock: Clock;
  private readonly scheduler: Scheduler;
  private readonly start0: LatLon;
  private readonly bearing0: number;
  private origin: { x: number; z: number; yaw: number } | null = null;

  constructor(camera: LensTransform, clock: Clock, scheduler: Scheduler, start: LatLon, startBearingDeg: number) {
    this.camera = camera;
    this.clock = clock;
    this.scheduler = scheduler;
    this.start0 = start;
    this.bearing0 = startBearingDeg;
  }

  private base(): { x: number; z: number; yaw: number } {
    if (!this.origin) {
      const p = toMetres(this.camera.getWorldPosition());
      this.origin = { x: p.x, z: p.z, yaw: yawOf(this.camera) };
    }
    return this.origin;
  }

  /** Where the wearer stands on the map now. */
  position(): LatLon {
    const o = this.base();
    const p = toMetres(this.camera.getWorldPosition());
    const dx = p.x - o.x;
    const dz = p.z - o.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-6) return this.start0;
    // a world direction with yaw psi is the compass bearing bearing0 - (psi - yaw0)
    const psi = Math.atan2(-dx, -dz);
    return offset(this.start0, d, wrap(this.bearing0 - (psi - o.yaw) * DEG));
  }

  /** Compass heading of where the wearer looks now. */
  heading(): number {
    const o = this.base();
    return wrap(this.bearing0 - (yawOf(this.camera) - o.yaw) * DEG);
  }

  /** The LocationSource: a 3 m fix every second, as a good outdoor GPS gives. */
  readonly location: LocationSource = {
    start: (sink) => {
      const send = (): void => sink({ t: this.clock.now(), pos: this.position(), accuracy: 3, speed: null });
      send();
      return this.scheduler.every(1000, send);
    },
  };

  /** The HeadingSource: ten readings a second. */
  readonly compass: HeadingSource = {
    start: (sink) => {
      const send = (): void => sink(this.heading(), this.clock.now());
      send();
      return this.scheduler.every(100, send);
    },
  };
}

/** Where to put the wearer for the simulator: at the stop, facing its landmark. */
export function previewStart(stop: Stop): { at: LatLon; facing: number } {
  return { at: stop.position, facing: targetBearing(stop) };
}

/**
 * A hit test that falls back to a flat floor (`floorY()`, Lens units) when
 * the real one has nothing, as in the Preview. On a device it is never used.
 */
export function withFloor(inner: LensHitTestSession | undefined, floorY: () => number): LensHitTestSession {
  const plane = (from: LensVec3, to: LensVec3): LensHit | null => {
    const y = floorY();
    const dy = to.y - from.y;
    if (Math.abs(dy) < 1e-9) return null;
    const k = (y - from.y) / dy;
    if (k < 0 || k > 1) return null;
    return {
      position: { x: from.x + (to.x - from.x) * k, y, z: from.z + (to.z - from.z) * k },
      normal: { x: 0, y: 1, z: 0 },
    };
  };
  return {
    hitTest: (from, to, cb) => {
      if (!inner) return cb(plane(from, to));
      inner.hitTest(from, to, (hit) => cb(hit ?? plane(from, to)));
    },
  };
}
