// GPS and compass on Specs, from Lens Studio's LocationService.
//
// Snap: Navigation accuracy "activates 6DoF pose from GPS" and fuses
// location; heading arrives as a north-aligned orientation that
// GeoLocation.getNorthAlignedHeading() turns into degrees; after an OS update
// the compass needs about 20 s of head-turning to calibrate; Navigation
// accuracy may be worse at night. The core smooths and judges all of it
// (heading.ts, stillness.ts); these adapters only pass readings on.

import type {
  Clock,
  HeadingSource,
  LocationReading,
  LocationSource,
  Scheduler,
  Unsubscribe,
} from "../../src/core/ports.ts";
import type { LensLocationService, LensQuat } from "./lens.ts";

/** Polls the location service (Snap's samples poll once a second). */
export class LensLocationSource implements LocationSource {
  private readonly service: LensLocationService;
  private readonly clock: Clock;
  private readonly scheduler: Scheduler;
  private readonly everyMs: number;

  constructor(service: LensLocationService, clock: Clock, scheduler: Scheduler, everyMs = 1000) {
    this.service = service;
    this.clock = clock;
    this.scheduler = scheduler;
    this.everyMs = everyMs;
  }

  start(sink: (r: LocationReading) => void): Unsubscribe {
    let live = true;
    let asking = false;
    const ask = (): void => {
      if (asking || !live) return;
      asking = true;
      this.service.getCurrentPosition(
        (p) => {
          asking = false;
          if (!live) return;
          sink({
            t: this.clock.now(),
            pos: { lat: p.latitude, lon: p.longitude },
            accuracy: Number.isFinite(p.horizontalAccuracy) && p.horizontalAccuracy > 0 ? p.horizontalAccuracy : 50,
            speed: null,
          });
        },
        (err) => {
          asking = false;
          if (!live) return;
          sink({
            t: this.clock.now(),
            error: `No location on the glasses (${err}). Check the Specs app is paired, location is allowed and there is internet.`,
          });
        },
      );
    };
    ask();
    const stop = this.scheduler.every(this.everyMs, ask);
    return () => {
      live = false;
      stop();
    };
  }
}

/**
 * Compass heading of where the wearer's head faces. `toDegrees` is
 * GeoLocation.getNorthAlignedHeading; `flip` is for the first device run: if
 * turning right makes the number go DOWN, Snap's heading is counter-clockwise
 * and flip must be true (the core wants clockwise from true north).
 */
export class LensHeadingSource implements HeadingSource {
  private readonly service: LensLocationService;
  private readonly toDegrees: (q: LensQuat) => number;
  private readonly clock: Clock;
  private readonly flip: boolean;

  constructor(service: LensLocationService, toDegrees: (q: LensQuat) => number, clock: Clock, flip = false) {
    this.service = service;
    this.toDegrees = toDegrees;
    this.clock = clock;
    this.flip = flip;
  }

  start(sink: (degrees: number, t: number) => void): Unsubscribe {
    let live = true;
    this.service.onNorthAlignedOrientationUpdate.add((q) => {
      if (!live) return;
      const d = this.toDegrees(q);
      if (!Number.isFinite(d)) return;
      sink((((this.flip ? -d : d) % 360) + 360) % 360, this.clock.now());
    });
    // Lens events have no general remove(); a stopped source just ignores readings.
    return () => {
      live = false;
    };
  }
}
