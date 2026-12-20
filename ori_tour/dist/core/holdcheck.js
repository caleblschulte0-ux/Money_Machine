// Did a placed figure stay put? The pilot's AR quality number, measured on the
// phone, not asserted. From the first frame a figure is drawn, it is watched
// for HOLD_WINDOW_MS (20 s); then it gets one verdict:
//
//   held   it stayed where it was put: the platform moved it no more than
//          HOLD_MAX_CORRECTION_M while correcting its map, and neither tracking
//          nor its anchor went missing for longer than HOLD_MAX_GAP_MS
//   moved  the platform shifted it further than that (the visitor sees a jump)
//   lost   tracking or its anchor dropped out (the figure froze or vanished)
//
// One verdict per placement (keyed by figure and anchor, so a re-place is a
// new placement). Only a device that reports tracking (WebXR) can be watched;
// Apple's Quick Look shows the figure itself and tells the page nothing.
export const HOLD_WINDOW_MS = 20_000;
export const HOLD_MAX_CORRECTION_M = 0.3;
export const HOLD_MAX_GAP_MS = 1_000;
export class HoldCheck {
    watches = new Map();
    /** Feed one rendered frame; returns the verdicts that came due on it. */
    frame(t, quality, figures) {
        const out = [];
        for (const f of figures) {
            const key = `${f.id}|${f.anchorId ?? "-"}`;
            let w = this.watches.get(key);
            if (!w) {
                if (!f.visible)
                    continue;
                w = { since: t, last: t, correctionM: 0, gapMs: 0, lostSince: null, done: false };
                this.watches.set(key, w);
                // a new anchor for the same figure replaces the old placement's watch
                for (const k of this.watches.keys())
                    if (k !== key && k.startsWith(`${f.id}|`))
                        this.watches.delete(k);
            }
            if (w.done)
                continue;
            w.correctionM = Math.max(w.correctionM, f.correctionM);
            const missing = quality !== "normal" || f.unlocatedMs > 0 || !f.visible;
            if (missing)
                w.lostSince ??= w.last;
            else if (w.lostSince != null) {
                w.gapMs = Math.max(w.gapMs, t - w.lostSince);
                w.lostSince = null;
            }
            const gap = Math.max(w.gapMs, w.lostSince != null ? t - w.lostSince : 0);
            w.last = t;
            if (t - w.since < HOLD_WINDOW_MS)
                continue;
            w.done = true;
            const result = gap > HOLD_MAX_GAP_MS ? "lost" : w.correctionM > HOLD_MAX_CORRECTION_M ? "moved" : "held";
            out.push({ figure: f.id, result, correctionM: Math.round(w.correctionM * 100) / 100 });
        }
        return out;
    }
}
