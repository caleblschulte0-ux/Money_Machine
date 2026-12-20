// The pilot collector's rules, platform-free: what one posted event may hold
// and what is kept. The phone already sends nothing identifying (pilot.ts);
// this is the server's side of the same promise. Only known fields of known
// types survive, everything else (an IP, a user agent, a stray field) is
// dropped, and the only thing added is `day`, the date in Sioux Falls. No
// time of day is kept, so one visitor's events cannot be lined up with a
// camera or a ticket log.
//
// The web port is collector/worker.js (a Cloudflare Worker); any other host
// calls acceptEvent the same way.

import { FEEDBACK_TEXT_MAX, PILOT_SCHEMA, type PilotEvent } from "./pilot.ts";

/** The pilot is in Sioux Falls: a day is a Central day. */
export const COLLECT_TZ = "America/Chicago";
/** Largest request body accepted, bytes. A real event is a few hundred. */
export const COLLECT_MAX_BYTES = 4096;

export type CollectedEvent = PilotEvent & { day: string };

const EVENTS = new Set(["opened", "started", "reached", "completed", "rated", "recommend", "ar", "held", "feedback"]);
const HELD = new Set(["held", "moved", "lost"]);
const MODES = new Set(["park", "here", "meeting", "sim", "replay"]);
const PLATFORMS = new Set(["ios", "android", "other"]);
const AR = new Set(["anchored", "quicklook", "fell-back"]);
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VISIT = /^[A-Za-z0-9-]{8,64}$/;

/** YYYY-MM-DD in Sioux Falls for a moment. */
export function centralDay(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: COLLECT_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

const printable = (c: string): string => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c);
const str = (v: unknown, max: number): string | null =>
  typeof v === "string" ? [...v].map(printable).join("").trim().slice(0, max) : null;

/**
 * The event as it is kept, or null if it is not a pilot event at all.
 * `tours` limits which tour ids are accepted (empty = any well-formed id).
 */
export function acceptEvent(raw: unknown, at: Date, tours: ReadonlySet<string> = new Set()): CollectedEvent | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.schema !== PILOT_SCHEMA) return null;
  if (typeof r.tour !== "string" || !ID.test(r.tour)) return null;
  if (tours.size > 0 && !tours.has(r.tour)) return null;
  if (typeof r.event !== "string" || !EVENTS.has(r.event)) return null;

  const e: CollectedEvent = {
    schema: PILOT_SCHEMA,
    tour: r.tour,
    event: r.event as PilotEvent["event"],
    day: centralDay(at),
  };
  if (typeof r.mode === "string" && MODES.has(r.mode)) e.mode = r.mode as PilotEvent["mode"];
  if (typeof r.platform === "string" && PLATFORMS.has(r.platform)) e.platform = r.platform as PilotEvent["platform"];
  if (typeof r.stop === "string" && ID.test(r.stop)) e.stop = r.stop;
  if (typeof r.visit === "string" && VISIT.test(r.visit)) e.visit = r.visit;
  if (typeof r.sign === "string" && /^\d{1,2}$/.test(r.sign)) e.sign = r.sign;

  switch (e.event) {
    case "reached":
      if (!e.stop) return null;
      break;
    case "rated":
      if (!Number.isInteger(r.stars) || (r.stars as number) < 1 || (r.stars as number) > 5) return null;
      e.stars = r.stars as number;
      break;
    case "recommend":
      if (typeof r.yes !== "boolean") return null;
      e.yes = r.yes;
      break;
    case "ar":
      if (typeof r.result !== "string" || !AR.has(r.result)) return null;
      e.result = r.result as PilotEvent["result"];
      break;
    case "held":
      if (typeof r.held !== "string" || !HELD.has(r.held)) return null;
      e.held = r.held as PilotEvent["held"];
      if (typeof r.figure === "string" && ID.test(r.figure)) e.figure = r.figure;
      break;
    case "feedback": {
      const f = r.feedback as Record<string, unknown> | null | undefined;
      if (typeof f !== "object" || f === null) return null;
      const text = str(f.text, FEEDBACK_TEXT_MAX) ?? "";
      const from = str(f.from, 80) ?? "";
      if (!text && !from) return null;
      const stars =
        Number.isInteger(f.stars) && (f.stars as number) >= 1 && (f.stars as number) <= 5 ? (f.stars as number) : null;
      e.feedback = { text, from, quoteOk: f.quoteOk === true, stars };
      break;
    }
  }
  return e;
}

/** All kept events as JSON lines, oldest first, for the results page (make_results.py). */
export function exportLines(events: readonly CollectedEvent[]): string {
  return events.map((e) => JSON.stringify(e)).join("\n") + (events.length ? "\n" : "");
}
