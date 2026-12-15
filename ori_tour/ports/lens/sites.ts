// Custom Locations: the mammoth on THE spot at the park, every visit.
//
// Specs can re-find a place someone scanned once (Snap's Custom Locations:
// scan with the Custom Locations Lens on a pair, publish, get a Location ID;
// a LocatedAtComponent in our Lens fires onFound when the wearer's glasses
// recognise the place). Content parented under that component stands where it
// stood in the scan, every time, with no GPS or compass error.
//
// The core already has the hook for this: a figure whose anchor can be
// RESTORED. TourFigures looks up "<storageKey>:<stopId>" in Storage on
// arrival and calls WorldTracker.restoreAnchor(handle). So a Custom Location
// is just a handle the Lens is born with (seededStorage in platform.ts), and
// LensWorldTracker resolves it once the place is found. If it is not found in
// time (no scan yet, bad light, wearer too far from a scanned viewpoint), the
// restore gives up and TourFigures places the figure from GPS and compass as
// on a phone. No core change, and a stop with no scan works as before.
//
// Today no stop has a Location ID: someone must scan Falls Park with a pair
// (docs/GLASSES_PORT.md). config/specs-sites.json carries the IDs when they
// exist.

import type { Vec3 } from "../../src/core/space.ts";

/** Where a stop's figure stands in its Custom Location's scan. */
export interface CustomSite {
  /** The published Location ID from the Custom Locations Lens. */
  locationId: string;
  /** The figure's feet, in the scan's own space, metres (+y up). Read it off the scan mesh in Lens Studio. */
  at: Vec3;
  /** Turn about +y in the scan's space, degrees (0 = the figure's front faces the scan's -z). */
  yawDeg: number;
}

const PREFIX = "customloc:";

export function customHandle(site: CustomSite): string {
  const n = (x: number): string => String(Math.round(x * 1000) / 1000);
  return `${PREFIX}${site.locationId}|${n(site.at.x)},${n(site.at.y)},${n(site.at.z)}|${n(site.yawDeg)}`;
}

/** The site in a handle, or null when it is not a Custom Location handle. */
export function parseCustomHandle(handle: string): CustomSite | null {
  if (!handle.startsWith(PREFIX)) return null;
  const [id, at, yaw] = handle.slice(PREFIX.length).split("|");
  const xyz = (at ?? "").split(",").map(Number);
  const yawDeg = Number(yaw);
  if (!id || xyz.length !== 3 || xyz.some((v) => !Number.isFinite(v)) || !Number.isFinite(yawDeg)) return null;
  return { locationId: id, at: { x: xyz[0]!, y: xyz[1]!, z: xyz[2]! }, yawDeg };
}

/**
 * The Storage seeds for a tour's scanned stops: "<storageKey>:<stopId>" ->
 * handle. storageKey is what TourFigures is given (OriTour.ts uses
 * "ori-figure-anchor:<tour id>", the same as the phone page).
 */
export function customSeeds(storageKey: string, sites: Readonly<Record<string, CustomSite>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [stopId, site] of Object.entries(sites)) out[`${storageKey}:${stopId}`] = customHandle(site);
  return out;
}

/** Problems with a sites file, as sentences (empty = usable). */
export function validateSites(input: unknown, stopIds: readonly string[]): string[] {
  const errs: string[] = [];
  if (typeof input !== "object" || input === null || Array.isArray(input)) return ["sites file is not an object"];
  const sites = (input as { sites?: unknown }).sites;
  if (typeof sites !== "object" || sites === null || Array.isArray(sites)) return ["sites missing"];
  for (const [stop, raw] of Object.entries(sites)) {
    if (!stopIds.includes(stop)) errs.push(`${stop}: not a stop in the tour`);
    const s = raw as Partial<CustomSite> | null;
    if (!s || typeof s.locationId !== "string" || !/^[A-Z0-9]{6,}$/.test(s.locationId))
      errs.push(`${stop}: locationId must be a published Location ID`);
    const a = s?.at;
    if (!a || ![a.x, a.y, a.z].every((v) => typeof v === "number" && Number.isFinite(v)))
      errs.push(`${stop}: at needs x, y, z in metres`);
    if (typeof s?.yawDeg !== "number" || !Number.isFinite(s.yawDeg)) errs.push(`${stop}: yawDeg missing`);
  }
  return errs;
}
