// TourSession: a running tour on one device. It owns the engine, connects the
// device's sources to it, plays narration through the AudioPort, re-evaluates
// on the Scheduler, and hands the Display a fresh ViewModel whenever anything
// changes. This is the whole runtime a port gets for free; a port supplies
// the adapters in ports.ts and nothing else.
import { TourEngine } from "./engine.js";
import { buildView } from "./view.js";
/** How long a held stop's scene stays up, with the reason as its caption, before the stop completes. */
export const HELD_SHOW_MS = 8000;
export class TourSession {
    engine;
    ports;
    opts;
    observers = [];
    stops = [];
    caption = "";
    /** A held narration standing in for audio: which stop, and when it completes. */
    held = null;
    constructor(tour, ports, opts = {}) {
        this.ports = ports;
        this.opts = opts;
        this.engine = new TourEngine(tour, { ...opts, onEvent: (e) => this.onEvent(e) });
    }
    get tour() {
        return this.engine.tour;
    }
    observe(o) {
        this.observers.push(o);
    }
    /** Start feeding the engine. Call from a user gesture (audio unlock, permissions). */
    async start(sources) {
        this.ports.audio.unlock?.();
        if (sources.heading?.request) {
            const err = await sources.heading.request();
            if (err)
                this.ports.display.notify?.(err);
        }
        this.stops.push(sources.location.start((r) => {
            for (const o of this.observers)
                o.location?.(r);
            this.engine.location(r);
            this.render();
        }));
        if (sources.heading) {
            this.stops.push(sources.heading.start((h, t) => {
                for (const o of this.observers)
                    o.heading?.(h, t);
                this.engine.heading(h, t);
                this.render();
            }));
        }
        if (sources.motion) {
            this.stops.push(sources.motion.start((a, t) => {
                for (const o of this.observers)
                    o.motion?.(a, t);
                this.engine.motion(a, t);
            }));
        }
        this.stops.push(this.ports.scheduler.every(this.opts.tickMs ?? 250, () => {
            const now = this.ports.clock.now();
            if (this.held && now >= this.held.until) {
                const id = this.held.stopId;
                this.held = null;
                this.caption = "";
                this.engine.narrationEnded(id, now);
            }
            this.engine.tick(this.ports.clock.now());
            this.render();
        }));
        this.render();
    }
    stop() {
        for (const s of this.stops)
            s();
        this.stops = [];
        this.held = null;
        this.ports.audio.stop();
    }
    // ------------------------------------------------------------ commands
    calibrate() {
        const ok = this.engine.calibrate(this.ports.clock.now());
        const s = this.engine.state.atStop;
        if (ok && s)
            this.ports.display.notify?.(`Compass set: you are facing ${s.facing.target_name}.`);
        this.render();
    }
    force() {
        this.engine.force(this.ports.clock.now());
        this.render();
    }
    skip() {
        this.ports.audio.stop();
        this.held = null;
        this.caption = "";
        this.engine.skip(this.ports.clock.now());
        this.render();
    }
    view() {
        return buildView(this.engine, this.caption, { hasMap: this.opts.hasMap ?? true });
    }
    render() {
        this.ports.display.render(this.view());
    }
    // ------------------------------------------------------------ events
    onEvent(e) {
        for (const o of this.observers)
            o.event?.(e);
        if (e.type === "narrate") {
            const stop = e.stop;
            if (stop.narration.held) {
                // Words no visitor may hear yet: show the scene and say why, never play them.
                this.held = { stopId: stop.id, until: e.t + HELD_SHOW_MS };
                this.caption = stop.narration.held;
                this.render();
                return;
            }
            this.held = null;
            this.ports.audio.play(stop.narration, (text) => {
                this.caption = text;
                this.render();
            }, () => {
                this.caption = "";
                this.engine.narrationEnded(stop.id, this.ports.clock.now());
                this.render();
            });
        }
        if (e.type === "stop-done") {
            if (this.held?.stopId === e.stop.id) {
                this.held = null;
                this.caption = "";
            }
            this.ports.display.notify?.(e.next ? `Stop ${e.stop.order} done. Next: ${e.next.name}.` : "Tour complete. Thanks for walking it.");
        }
    }
}
