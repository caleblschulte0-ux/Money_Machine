// Pilot counts: how a tour is used, with no personal data. The spring 2027
// Falls Park pilot is judged on a few numbers (tours started at the park,
// stops reached, tours finished, a 1-5 rating and "would you recommend it"),
// and this is the one place they are counted, the same on every device.
//
// What is never kept in the counts: location, time of day, any id for the
// visitor or the device, free text. Each count is a tally kept in the device's
// Storage. A port may also send each event, as it happens, to a collection
// address set in config (the web port: config/pilot.json `report_url`). An
// event is a bare name plus mode, stop and platform, the sign code the visitor
// scanned (?s=), and a VISIT id: a random id made when a tour starts, held
// only in memory and replaced at the next start, so a collector can tell
// "this visit reached stop 3" without ever being able to follow a phone from
// one visit to the next.
//
// Feedback is separate and optional: a visitor may type what they thought,
// where they are visiting from, and tick "OK to quote me". Only what they
// typed is kept, in its own list, and sent with the visit id.

import type { EngineEvent } from "./engine.ts";
import type { HoldResult } from "./holdcheck.ts";
import type { Storage } from "./ports.ts";
import type { SessionObserver } from "./session.ts";

export const PILOT_SCHEMA = "ori.pilot/1";
export const PILOT_KEY = "ori.pilot/1";
export const FEEDBACK_KEY = "ori.feedback/1";
/** Feedback kept on one device, newest last; older entries drop off. */
export const FEEDBACK_MAX = 50;
/** Longest free text kept, characters. */
export const FEEDBACK_TEXT_MAX = 600;

/** How a figure came up: anchored in the page, handed to Apple's AR view, or not at all. */
export type ArResult = "anchored" | "quicklook" | "fell-back";

export interface Feedback {
  text: string;
  from: string;
  /** The visitor ticked "OK to quote me (first name and hometown)". */
  quoteOk: boolean;
  stars: number | null;
}

/** How the tour was started. Only "park" is pilot data; the others are demos and tests. */
export type PilotMode = "park" | "here" | "meeting" | "sim" | "replay";
export type Platform = "ios" | "android" | "other";

export interface ModeCounts {
  started: number;
  /** stop id -> times its scene came up (the stop was reached and shown) */
  reached: Record<string, number>;
  completed: number;
}

export interface PilotCounts {
  schema: typeof PILOT_SCHEMA;
  tour: string;
  opened: Record<Platform, number>;
  modes: Partial<Record<PilotMode, ModeCounts>>;
  /** index 0 = one star ... index 4 = five stars */
  ratings: [number, number, number, number, number];
  recommend: { yes: number; no: number };
  /** figure placements by how they came up */
  ar?: Partial<Record<ArResult, number>>;
  /** figures watched for their first 20 s, by verdict (holdcheck.ts) */
  held?: Partial<Record<HoldResult, number>>;
  /** tours started per sign code (?s=) */
  signs?: Record<string, number>;
}

/** One event as a port may send it: nothing that identifies anyone. */
export interface PilotEvent {
  schema: typeof PILOT_SCHEMA;
  tour: string;
  event: "opened" | "started" | "reached" | "completed" | "rated" | "recommend" | "ar" | "held" | "feedback";
  mode?: PilotMode;
  platform?: Platform;
  stop?: string;
  stars?: number;
  yes?: boolean;
  /** random per tour started, never stored past it */
  visit?: string;
  /** the sign the visitor scanned to open the tour */
  sign?: string;
  result?: ArResult;
  /** "held" events: did the figure stay put for its first 20 s */
  held?: HoldResult;
  /** "held" events: the figure id */
  figure?: string;
  feedback?: Feedback;
}

/** A sign code from the URL (?s=1 .. ?s=99), or null. Anything else is ignored. */
export function signCode(raw: string | null): string | null {
  return raw && /^\d{1,2}$/.test(raw) ? raw : null;
}

const empty = (tour: string): PilotCounts => ({
  schema: PILOT_SCHEMA,
  tour,
  opened: { ios: 0, android: 0, other: 0 },
  modes: {},
  ratings: [0, 0, 0, 0, 0],
  recommend: { yes: 0, no: 0 },
});

export class PilotLog {
  private readonly storage: Storage;
  private readonly tour: string;
  private readonly send: ((e: PilotEvent) => void) | null;
  private mode: PilotMode | null = null;
  private platform: Platform = "other";
  private visit: string | null = null;
  private readonly sign: string | null;
  private readonly newVisit: () => string;

  constructor(
    storage: Storage,
    tour: string,
    send: ((e: PilotEvent) => void) | null = null,
    opts: { sign?: string | null; newVisit?: () => string } = {},
  ) {
    this.storage = storage;
    this.tour = tour;
    this.send = send;
    this.sign = opts.sign ?? null;
    this.newVisit = opts.newVisit ?? (() => "");
  }

  /** Everything counted on this device for this tour. A damaged record starts again from zero. */
  counts(): PilotCounts {
    try {
      const all = JSON.parse(this.storage.get(PILOT_KEY) ?? "{}") as Record<string, PilotCounts>;
      const c = all[this.tour];
      if (c && c.schema === PILOT_SCHEMA && Array.isArray(c.ratings) && c.ratings.length === 5) return c;
    } catch {
      /* damaged: start again */
    }
    return empty(this.tour);
  }

  private save(c: PilotCounts): void {
    let all: Record<string, PilotCounts> = {};
    try {
      all = JSON.parse(this.storage.get(PILOT_KEY) ?? "{}") as Record<string, PilotCounts>;
    } catch {
      all = {};
    }
    all[this.tour] = c;
    this.storage.set(PILOT_KEY, JSON.stringify(all));
  }

  private emit(e: Omit<PilotEvent, "schema" | "tour">): void {
    if (!this.send) return;
    const extra: Partial<PilotEvent> = {};
    if (this.visit) extra.visit = this.visit;
    if (this.sign) extra.sign = this.sign;
    this.send({ schema: PILOT_SCHEMA, tour: this.tour, ...e, ...extra });
  }

  private modeCounts(c: PilotCounts, mode: PilotMode): ModeCounts {
    return (c.modes[mode] ??= { started: 0, reached: {}, completed: 0 });
  }

  opened(platform: Platform): void {
    this.platform = platform;
    const c = this.counts();
    c.opened[platform] = (c.opened[platform] ?? 0) + 1;
    this.save(c);
    this.emit({ event: "opened", platform });
  }

  started(mode: PilotMode): void {
    this.mode = mode;
    this.visit = this.newVisit() || null;
    const c = this.counts();
    this.modeCounts(c, mode).started++;
    if (this.sign && mode === "park") (c.signs ??= {})[this.sign] = (c.signs[this.sign] ?? 0) + 1;
    this.save(c);
    this.emit({ event: "started", mode, platform: this.platform });
  }

  reached(stopId: string): void {
    if (!this.mode) return;
    const c = this.counts();
    const m = this.modeCounts(c, this.mode);
    m.reached[stopId] = (m.reached[stopId] ?? 0) + 1;
    this.save(c);
    this.emit({ event: "reached", mode: this.mode, stop: stopId, platform: this.platform });
  }

  completed(): void {
    if (!this.mode) return;
    const c = this.counts();
    this.modeCounts(c, this.mode).completed++;
    this.save(c);
    this.emit({ event: "completed", mode: this.mode, platform: this.platform });
  }

  /** A 1-5 rating. Anything else is ignored. */
  rate(stars: number): boolean {
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) return false;
    const c = this.counts();
    c.ratings[stars - 1] = (c.ratings[stars - 1] ?? 0) + 1;
    this.save(c);
    this.emit({ event: "rated", stars, mode: this.mode ?? undefined, platform: this.platform });
    return true;
  }

  recommend(yes: boolean): void {
    const c = this.counts();
    if (yes) c.recommend.yes++;
    else c.recommend.no++;
    this.save(c);
    this.emit({ event: "recommend", yes, mode: this.mode ?? undefined, platform: this.platform });
  }

  /** A figure came up anchored in the page, in Apple's AR view, or fell back to none. */
  ar(result: ArResult): void {
    const c = this.counts();
    const ar = (c.ar ??= {});
    ar[result] = (ar[result] ?? 0) + 1;
    this.save(c);
    this.emit({ event: "ar", result, mode: this.mode ?? undefined, platform: this.platform });
  }

  /** A placed figure's 20-second verdict (holdcheck.ts). */
  held(result: HoldResult, figure: string): void {
    const c = this.counts();
    const h = (c.held ??= {});
    h[result] = (h[result] ?? 0) + 1;
    this.save(c);
    this.emit({ event: "held", held: result, figure, mode: this.mode ?? undefined, platform: this.platform });
  }

  /** Optional words from the visitor. Empty feedback is not kept. Returns what was kept. */
  feedback(raw: { text?: string; from?: string; quoteOk?: boolean; stars?: number | null }): Feedback | null {
    const f: Feedback = {
      text: (raw.text ?? "").trim().slice(0, FEEDBACK_TEXT_MAX),
      from: (raw.from ?? "").trim().slice(0, 80),
      quoteOk: !!raw.quoteOk,
      stars: raw.stars != null && Number.isInteger(raw.stars) && raw.stars >= 1 && raw.stars <= 5 ? raw.stars : null,
    };
    if (!f.text && !f.from) return null;
    let list: Feedback[] = [];
    try {
      const old: unknown = JSON.parse(this.storage.get(FEEDBACK_KEY) ?? "[]");
      if (Array.isArray(old)) list = old as Feedback[];
    } catch {
      list = [];
    }
    list.push(f);
    this.storage.set(FEEDBACK_KEY, JSON.stringify(list.slice(-FEEDBACK_MAX)));
    this.emit({ event: "feedback", feedback: f, mode: this.mode ?? undefined, platform: this.platform });
    return f;
  }

  /** Everything this device kept, as CSV rows (one count per row), for a staff export. */
  csv(): string {
    const c = this.counts();
    const rows: string[][] = [["what", "detail", "count"]];
    for (const p of ["ios", "android", "other"] as const) rows.push(["opened", p, String(c.opened[p] ?? 0)]);
    for (const [mode, m] of Object.entries(c.modes)) {
      rows.push([`${mode} started`, "", String(m.started)]);
      for (const [stop, n] of Object.entries(m.reached)) rows.push([`${mode} reached`, stop, String(n)]);
      rows.push([`${mode} finished`, "", String(m.completed)]);
    }
    c.ratings.forEach((n, i) => rows.push(["rating", `${i + 1} stars`, String(n)]));
    rows.push(["recommend", "yes", String(c.recommend.yes)], ["recommend", "no", String(c.recommend.no)]);
    for (const [r, n] of Object.entries(c.ar ?? {})) rows.push(["figure", r, String(n)]);
    for (const [r, n] of Object.entries(c.held ?? {})) rows.push(["figure first 20 s", r, String(n)]);
    for (const [sgn, n] of Object.entries(c.signs ?? {})) rows.push(["park start from sign", sgn, String(n)]);
    const q = (x: string): string => (/[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x);
    return rows.map((r) => r.map(q).join(",")).join("\n") + "\n";
  }

  /** Counts a stop when its story starts, and the tour when it finishes. */
  observer(): SessionObserver {
    return {
      event: (e: EngineEvent) => {
        if (e.type === "narrate") this.reached(e.stop.id);
        if (e.type === "tour-done") this.completed();
      },
    };
  }
}

/** The pilot's headline numbers from a set of counts (park mode only). */
export function pilotSummary(c: PilotCounts, stopIds: readonly string[]) {
  const park = c.modes.park ?? { started: 0, reached: {}, completed: 0 };
  const rated = c.ratings.reduce((n, k) => n + k, 0);
  const stars = c.ratings.reduce((n, k, i) => n + k * (i + 1), 0);
  const last = stopIds.at(-1);
  const first = stopIds[0];
  const answered = c.recommend.yes + c.recommend.no;
  return {
    starts: park.started,
    reachedFirst: first ? (park.reached[first] ?? 0) : 0,
    reachedLast: last ? (park.reached[last] ?? 0) : 0,
    completed: park.completed,
    rating: rated ? Math.round((stars / rated) * 10) / 10 : null,
    ratings: rated,
    recommendPct: answered ? Math.round((c.recommend.yes / answered) * 100) : null,
  };
}
