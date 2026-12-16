// The same-day switch: Parks (or ORI on their word) can close the whole tour,
// or one stop, from a small file next to the package (content/<tour>/live.json),
// and every phone obeys it the next time it opens with signal, including
// phones that hold the tour in their offline cache (the service worker always
// asks the network for this one file first). With no signal a phone uses the
// last switch it saw; it never invents one.

import type { Tour } from "./types.ts";

export const LIVE_SCHEMA = "ori.live/1";

export interface LiveStatus {
  schema: typeof LIVE_SCHEMA;
  /** false closes the whole tour (the meeting demo and tests still run). */
  tour_open: boolean;
  /** Said to visitors when the tour is closed. */
  message?: string;
  /** Stops closed today, each with what visitors are told. */
  closed_stops?: { id: string; message?: string }[];
}

export interface LiveState {
  open: boolean;
  message: string | null;
  /** stop id -> what visitors are told */
  closed: Map<string, string>;
}

export const OPEN: LiveState = { open: true, message: null, closed: new Map() };

/** Problems with a live file, or none. */
export function validateLive(raw: unknown): string[] {
  if (typeof raw !== "object" || raw === null) return ["live: not an object"];
  const l = raw as Record<string, unknown>;
  const errs: string[] = [];
  if (l.schema !== LIVE_SCHEMA) errs.push(`live: schema must be ${LIVE_SCHEMA}`);
  if (typeof l.tour_open !== "boolean") errs.push("live: tour_open must be true or false");
  if (l.message !== undefined && typeof l.message !== "string") errs.push("live: message must be text");
  if (l.closed_stops !== undefined) {
    if (!Array.isArray(l.closed_stops)) errs.push("live: closed_stops must be a list");
    else
      l.closed_stops.forEach((c: unknown, i) => {
        const o = c as Record<string, unknown> | null;
        if (!o || typeof o.id !== "string" || !o.id) errs.push(`live: closed_stops[${i}] needs an id`);
      });
  }
  return errs;
}

/**
 * What the switch means for this tour. A file that does not validate is
 * ignored (the tour stays as it was), never read as "closed" by accident and
 * never as "open" over a closure: the caller keeps its last good state.
 */
export function liveState(tour: Tour, raw: unknown): LiveState | null {
  if (validateLive(raw).length) return null;
  const l = raw as LiveStatus;
  const ids = new Set(tour.stops.map((s) => s.id));
  const closed = new Map<string, string>();
  for (const c of l.closed_stops ?? []) {
    if (ids.has(c.id)) closed.set(c.id, c.message?.trim() || "This stop is closed today.");
  }
  const allClosed = tour.stops.length > 0 && tour.stops.every((s) => closed.has(s.id));
  return {
    open: l.tour_open && !allClosed,
    message: l.tour_open && !allClosed ? null : l.message?.trim() || "The tour is closed today.",
    closed,
  };
}
