// The frame budget on glasses. A see-through display that drops frames makes
// a world-locked figure swim, and Snap stops a Specs browser page that runs
// out of memory, so when the frame rate stays under LOW_FPS for LOW_FOR_MS a
// port draws less (the web glasses page hides the fur shells, the costliest
// thing it draws) and tells the wearer once. Platform-free: the port feeds
// frame times from its own clock.
export const LOW_FPS = 40;
export const LOW_FOR_MS = 3000;
export class FrameBudget {
    times = [];
    lowSince = null;
    fps = 0;
    /** Feed a frame time; true once when the page should lighten. */
    tick(now) {
        this.times.push(now);
        while (this.times.length > 2 && now - this.times[0] > 1000)
            this.times.shift();
        const span = now - this.times[0];
        this.fps = span > 0 ? ((this.times.length - 1) * 1000) / span : 0;
        if (span < 900)
            return false; // not a full second yet
        if (this.fps >= LOW_FPS) {
            this.lowSince = null;
            return false;
        }
        this.lowSince ??= now;
        if (now - this.lowSince >= LOW_FOR_MS) {
            this.lowSince = Number.POSITIVE_INFINITY; // once
            return true;
        }
        return false;
    }
}
