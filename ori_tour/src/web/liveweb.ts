// The web port's side of the same-day switch (src/core/live.ts): ask the
// network for content/<tour>/live.json every time (sw.js never answers it from
// the cache first), remember the last good one, and use that with no signal.

import { liveState, OPEN, type LiveState } from "../core/live.ts";
import type { Tour } from "../core/types.ts";
import { browserStorage, fetchSoon } from "./platform.ts";

/** How long the switch may take on a weak signal before the last one seen is used. */
const LIVE_WAIT_MS = 3500;

export async function loadLive(base: string, tour: Tour): Promise<LiveState> {
  const storage = browserStorage();
  const key = `ori.live:${tour.id}`;
  try {
    const r = await fetchSoon(base + "live.json", LIVE_WAIT_MS, { cache: "no-store" });
    if (r.ok) {
      const raw: unknown = await r.json();
      const st = liveState(tour, raw);
      if (st) {
        storage.set(key, JSON.stringify(raw));
        return st;
      }
    }
  } catch {
    /* no signal: fall back to the last switch seen */
  }
  try {
    return liveState(tour, JSON.parse(storage.get(key) ?? "null")) ?? OPEN;
  } catch {
    return OPEN;
  }
}
