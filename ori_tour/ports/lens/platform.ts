// Time, timers, storage and package files on Specs (Lens Studio).
//
// Lens scripts have no setInterval: everything runs off the Lens's per-frame
// UpdateEvent. FrameScheduler turns the core's Scheduler.every() into checks
// on each frame; OriTour.ts calls tick() once per frame.

import type { AssetLoader, Clock, Scheduler, Storage, Unsubscribe } from "../../src/core/ports.ts";
import type { LensDataStore } from "./lens.ts";

/** Clock from Lens `getTime()` (seconds since the Lens started): pass `() => getTime() * 1000`. */
export const lensClock = (nowMs: () => number): Clock => ({ now: nowMs });

/** Scheduler.every() run from the frame loop. */
export class FrameScheduler implements Scheduler {
  private readonly jobs = new Set<{ ms: number; due: number; fn: () => void }>();
  private readonly clock: Clock;

  constructor(clock: Clock) {
    this.clock = clock;
  }

  every(ms: number, fn: () => void): Unsubscribe {
    const job = { ms, due: this.clock.now() + ms, fn };
    this.jobs.add(job);
    return () => {
      this.jobs.delete(job);
    };
  }

  /** Call once per frame. A job late by several periods runs once, not in a burst. */
  tick(): void {
    const now = this.clock.now();
    for (const j of [...this.jobs]) {
      if (now < j.due || !this.jobs.has(j)) continue;
      j.due = Math.max(j.due + j.ms, now);
      j.fn();
    }
  }
}

/**
 * Storage on `global.persistentStorageSystem.store`. A missing key reads as
 * "" there; the core expects null. Where `remove` is missing the key is set to "".
 */
export function lensStorage(store: LensDataStore): Storage {
  return {
    get: (k) => {
      if (store.has && !store.has(k)) return null;
      const v = store.getString(k);
      return v === "" ? null : v;
    },
    set: (k, v) => store.putString(k, v),
    remove: (k) => (store.remove ? store.remove(k) : store.putString(k, "")),
  };
}

/**
 * Storage with fixed values underneath: a key the device has not stored reads
 * the seed, and removing a seeded key only removes what the device stored.
 * The Custom Location handles (sites.ts) arrive this way, so TourFigures finds
 * them where it keeps every persisted anchor handle and needs no change.
 */
export function seededStorage(base: Storage, seeds: Readonly<Record<string, string>>): Storage {
  return {
    get: (k) => base.get(k) ?? seeds[k] ?? null,
    set: (k, v) => base.set(k, v),
    remove: (k) => base.remove(k),
  };
}

/**
 * Package files bundled into the Lens: Lens Studio imports tour.json, map.json
 * and the cue files as text assets (`asset.text`). OriTour.ts lists them by
 * their package path ("content/falls-park/tour.json" -> its text).
 */
export function bundledAssets(files: ReadonlyMap<string, string>): AssetLoader {
  const read = (path: string): Promise<string> => {
    const text = files.get(path.replace(/^\.\//, ""));
    return text == null ? Promise.reject(new Error(`${path} is not bundled in the Lens`)) : Promise.resolve(text);
  };
  return {
    text: read,
    json: async (path) => JSON.parse(await read(path)) as unknown,
  };
}
