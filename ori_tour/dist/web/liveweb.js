// The web port's side of the same-day switch (src/core/live.ts): ask the
// network for content/<tour>/live.json every time (sw.js never answers it from
// the cache first), remember the last good one, and use that with no signal.
import { liveState, OPEN } from "../core/live.js";
import { browserStorage } from "./platform.js";
export async function loadLive(base, tour) {
    const storage = browserStorage();
    const key = `ori.live:${tour.id}`;
    try {
        const r = await fetch(base + "live.json", { cache: "no-store" });
        if (r.ok) {
            const raw = await r.json();
            const st = liveState(tour, raw);
            if (st) {
                storage.set(key, JSON.stringify(raw));
                return st;
            }
        }
    }
    catch {
        /* no signal: fall back to the last switch seen */
    }
    try {
        return liveState(tour, JSON.parse(storage.get(key) ?? "null")) ?? OPEN;
    }
    catch {
        return OPEN;
    }
}
