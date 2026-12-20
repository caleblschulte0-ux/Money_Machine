// Meeting-room demo: the whole Falls Park tour, played at a table with no
// walking, for showing a parks or tourism official what a visitor gets.
//
// It is the real tour engine (src/core) fed by SimulatedSensors: the demo
// walks the mapped route at a brisk pace (audio only while moving, as at the
// park), arrives, turns to face each landmark, stands still for the scene and
// plays the real narration with captions. The screen says plainly that the
// walk is simulated. The presenter can skip ahead, mute, open the sources,
// put the stop's figure on the table (iPhone: Apple's AR view; elsewhere the
// figure page) and start over.
import { bearing, distance, ll, offset, turn } from "../core/geo.js";
import { figureById } from "../core/figures.js";
import { targetBearing } from "../core/tour.js";
import { openQuickLook, prefetchUsdz, quickLookAvailable } from "./qlink.js";
/** Walking pace of the simulated visitor, m/s, and how much faster than real time the demo walks. */
export const WALK_MPS = 1.4;
export const DEMO_SPEEDUP = 12;
const STEP_MS = 200;
/** Longest the demo waits for its sound and pictures before it starts anyway. */
const WARM_MAX_MS = 12000;
const $ = (id) => {
    const el = document.getElementById(id);
    if (!el)
        throw new Error(`#${id} missing from index.html`);
    return el;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Minutes the real walk takes at the park: walking the legs plus each stop's narration. */
export function realMinutes(tour, map) {
    const walk = map.legs.reduce((n, l) => n + l.metres, 0) / WALK_MPS;
    const talk = tour.stops.reduce((n, s) => n + (s.narration.duration_s ?? 20) + 15, 0);
    return Math.max(1, Math.round((walk + talk) / 60));
}
export class MeetingDemo {
    d;
    jump = false;
    stopped = false;
    usdz = new Map();
    constructor(deps) {
        this.d = deps;
    }
    /** Wire the presenter bar and walk the tour. Call inside the start tap's handler chain. */
    async run() {
        const d = this.d;
        document.body.classList.add("meeting", "sim");
        $("meetingBar").hidden = false;
        $("demoBanner").hidden = false;
        $("mtAhead").onclick = () => {
            const st = d.session()?.engine.state;
            // at a stop: end its story; on the way: skip the walk to the next stop
            if (st && (st.narrating || st.showing))
                d.session()?.skip();
            else
                this.jump = true;
        };
        $("mtMute").onclick = () => {
            d.audio.muted = !d.audio.muted;
            $("mtMute").textContent = d.audio.muted ? "Sound off" : "Sound on";
            if (d.audio.muted)
                d.audio.stop();
        };
        $("mtSources").onclick = () => d.showSources();
        $("mtRestart").onclick = () => d.restart();
        // Prepare every figure's Apple AR file ahead of the tap that opens it.
        if (quickLookAvailable()) {
            for (const s of d.tour.stops) {
                const f = this.figureOf(s);
                if (f && !this.usdz.has(f.id))
                    this.usdz.set(f.id, prefetchUsdz(f.file.usdz));
            }
        }
        await this.warm();
        await this.walk();
    }
    /**
     * Fetch every stop's narration, captions and scene art before the walk
     * starts, so a weak meeting-room signal does not cut the story mid-stop.
     * Says how far it got on the banner; gives up waiting after WARM_MAX_MS and
     * plays anyway (a stop whose sound is late goes on as captions).
     */
    async warm() {
        const files = new Set();
        for (const s of this.d.tour.stops) {
            if (s.narration.held)
                continue;
            if (s.narration.audio)
                files.add(s.narration.audio);
            if (s.narration.cues)
                files.add(s.narration.cues);
            for (const l of s.scene.layers ?? [])
                files.add(l.src);
        }
        if (!files.size)
            return;
        const banner = $("demoBanner");
        const plain = banner.textContent ?? "";
        let got = 0;
        const show = () => {
            banner.textContent = `Getting the tour ready… ${got} of ${files.size}`;
        };
        show();
        const all = Promise.all([...files].map((f) => fetch(f)
            .then((r) => r.arrayBuffer())
            .catch(() => null)
            .finally(() => {
            got++;
            show();
        })));
        await Promise.race([all, sleep(WARM_MAX_MS)]);
        banner.textContent = plain;
    }
    stop() {
        this.stopped = true;
    }
    figureOf(stop) {
        return stop.figure ? (figureById(stop.figure.model) ?? null) : null;
    }
    /** Show "Put the <figure> on this table" for a stop's figure. */
    offerFigure(stop) {
        const f = this.figureOf(stop);
        const btn = $("mtFigure");
        if (!f)
            return;
        btn.hidden = false;
        btn.textContent = `Put the ${f.name} on this table`;
        const ios = quickLookAvailable();
        btn.onclick = () => {
            if (!ios) {
                location.href = `ar.html?figure=${encodeURIComponent(f.id)}`;
                return;
            }
            // the blob must already exist: Quick Look only opens inside the tap
            void this.usdz.get(f.id)?.then((url) => {
                if (url)
                    openQuickLook(url);
            });
        };
        const endBtn = $("endFigure");
        endBtn.hidden = false;
        endBtn.textContent = btn.textContent;
        endBtn.onclick = btn.onclick;
        // Warm the promise so the tap opens at once on iPhone.
        void this.usdz.get(f.id);
    }
    // Walks the whole route: along each leg (audio only while moving), then
    // arrives, turns to face the landmark and stands still for the scene.
    async walk() {
        const { tour, map, sim } = this.d;
        const first = tour.stops[0];
        sim.set(tour.start.position, 0);
        if (first)
            sim.face(bearing(tour.start.position, first.position));
        await sleep(1200);
        for (const leg of map.legs) {
            const stop = tour.stops.find((x) => x.id === leg.to);
            if (!stop || this.stopped)
                continue;
            this.jump = false;
            const step = WALK_MPS * DEMO_SPEEDUP * (STEP_MS / 1000);
            for (let i = 0; i + 1 < leg.line.length && !this.jump && !this.stopped; i++) {
                const pa = leg.line[i];
                const pb = leg.line[i + 1];
                if (!pa || !pb)
                    continue;
                const a = ll(pa);
                const b = ll(pb);
                const dist = distance(a, b);
                const brg = bearing(a, b);
                for (let m = 0; m < dist && !this.jump && !this.stopped; m += step) {
                    sim.face(brg);
                    sim.set(offset(a, m, brg), WALK_MPS);
                    await sleep(STEP_MS);
                }
            }
            if (this.stopped)
                return;
            this.jump = false;
            sim.set(stop.position, 0);
            await sleep(700);
            const target = targetBearing(stop);
            while (Math.abs(turn(sim.heading, target)) > 3 && !this.stopped) {
                const dd = turn(sim.heading, target);
                sim.face(sim.heading + Math.sign(dd) * Math.min(8, Math.abs(dd)));
                await sleep(50);
            }
            const visited = () => this.d.session()?.engine.state.visited.has(stop.id) ?? true;
            let offered = false;
            while (!visited() && !this.stopped) {
                sim.set(sim.pos, 0);
                if (!offered && this.d.session()?.engine.state.showing?.id === stop.id) {
                    this.offerFigure(stop);
                    offered = true;
                }
                await sleep(250);
            }
            if (!offered)
                this.offerFigure(stop);
            await sleep(this.jump ? 200 : 1500);
        }
    }
}
/** The end card's words, from the package: never a claim the tour does not make. */
export function endSummary(tour, map) {
    const metres = Math.round(map.legs.reduce((n, l) => n + l.metres, 0) / 10) * 10;
    return `${tour.stops.length} stops · about ${metres} m of walking path · about ${realMinutes(tour, map)} minutes on foot`;
}
