// AudioPort for browsers. Plays the package's pre-generated audio when it has
// one (captions follow its cue file; works with no signal once cached),
// otherwise the browser's own voice sentence by sentence, otherwise captions
// alone at reading pace. onEnd is called exactly once per play().
//
// iPhone: Safari only lets an <audio> element play after a tap, and the
// narration starts long after the tap (on arrival, or minutes into the
// meeting demo). So unlock() plays a moment of silence on ONE element inside
// the tap, and every narration reuses that element, which Safari then allows.
//
// Weak signal: if the file has not started within START_TIMEOUT_MS, or
// stalls, or errors, the stop carries on as captions at reading pace from
// where it was, and a watchdog ends any play that overruns its length, so a
// slow network can never leave the tour stuck on one stop.
import { readingMs, sentences } from "../core/text.js";
/** Seconds of silence as a WAV data URI: what unlock() plays inside the tap. */
function silence() {
    const rate = 8000;
    const n = rate / 10;
    const buf = new DataView(new ArrayBuffer(44 + n));
    const str = (o, t) => [...t].forEach((c, i) => buf.setUint8(o + i, c.charCodeAt(0)));
    str(0, "RIFF");
    buf.setUint32(4, 36 + n, true);
    str(8, "WAVEfmt ");
    buf.setUint32(16, 16, true);
    buf.setUint16(20, 1, true);
    buf.setUint16(22, 1, true);
    buf.setUint32(24, rate, true);
    buf.setUint32(28, rate, true);
    buf.setUint16(32, 1, true);
    buf.setUint16(34, 8, true);
    str(36, "data");
    buf.setUint32(40, n, true);
    for (let i = 0; i < n; i++)
        buf.setUint8(44 + i, 128);
    let bin = "";
    for (let i = 0; i < buf.byteLength; i++)
        bin += String.fromCharCode(buf.getUint8(i));
    return `data:audio/wav;base64,${btoa(bin)}`;
}
/** How long a narration file may take to start before the stop goes on as captions. */
export const START_TIMEOUT_MS = 6000;
/** Plays the leader's file where the leader is (a follower's SyncPlayer), on one element unlocked in a tap. */
export class SyncAudio {
    el;
    file = null;
    started = false;
    muted = false;
    constructor() {
        this.el = new Audio();
        this.el.preload = "auto";
        this.el.setAttribute("playsinline", "");
        // keep the pitch when the rate nudges, so a catch-up is inaudible
        this.el.preservesPitch = true;
        this.el.onplaying = () => void (this.started = true);
    }
    /** Inside the Join tap: lets this element play later without one (iPhone). */
    unlock() {
        this.el.src = silence();
        this.el.play().catch(() => { });
    }
    start(audio, atS) {
        this.file = audio;
        this.started = false;
        this.el.src = audio;
        this.el.playbackRate = 1;
        const go = () => {
            if (this.file !== audio)
                return;
            this.el.currentTime = atS;
            this.el.muted = this.muted;
            this.el.play().catch(() => { });
        };
        if (this.el.readyState >= 1)
            go();
        else
            this.el.addEventListener("loadedmetadata", go, { once: true });
    }
    position() {
        return this.file && this.started && !this.el.paused ? this.el.currentTime : null;
    }
    setRate(rate) {
        if (Math.abs(this.el.playbackRate - rate) > 0.002)
            this.el.playbackRate = rate;
    }
    seek(s) {
        if (Number.isFinite(s) && s >= 0)
            this.el.currentTime = s;
    }
    stop() {
        this.file = null;
        this.started = false;
        this.el.pause();
    }
}
export class WebAudio {
    muted = false;
    token = 0;
    audio = null;
    file = null;
    /** The one element every narration plays through (unlocked inside a tap). */
    el = null;
    guards = [];
    timer;
    cueCache = new Map();
    assets;
    onCaption = () => { };
    constructor(assets) {
        this.assets = assets;
    }
    /** iOS only lets speech start after a user gesture: call from a tap. */
    unlock() {
        if (!this.el) {
            this.el = new Audio();
            this.el.preload = "auto";
            this.el.setAttribute("playsinline", "");
        }
        if (this.el.paused) {
            this.el.src = silence();
            this.el.play().catch(() => {
                /* not allowed outside a tap: narration falls back to captions */
            });
        }
        if ("speechSynthesis" in window) {
            const u = new SpeechSynthesisUtterance(" ");
            u.volume = 0;
            speechSynthesis.speak(u);
        }
    }
    /** The narration file playing now and how far in, for a group's followers (groupsync.ts); null when none is. */
    nowPlaying() {
        const a = this.audio;
        if (!a || !this.file || a.paused || a.currentTime <= 0)
            return null;
        return { audio: this.file, posS: a.currentTime };
    }
    stop() {
        this.token++;
        this.file = null;
        if ("speechSynthesis" in window)
            speechSynthesis.cancel();
        if (this.audio) {
            this.audio.onended = this.audio.ontimeupdate = this.audio.onerror = this.audio.onstalled = null;
            this.audio.pause();
            this.audio = null;
        }
        clearTimeout(this.timer);
        for (const g of this.guards)
            clearTimeout(g);
        this.guards = [];
        this.onCaption("");
    }
    play(narration, onCaption, onEnd) {
        this.stop();
        this.onCaption = onCaption;
        const token = this.token;
        const lines = sentences(narration.text);
        let ended = false;
        const done = () => {
            if (token !== this.token || ended)
                return;
            ended = true;
            onCaption("");
            onEnd();
        };
        if (narration.audio && !this.muted) {
            const audio = this.el ?? new Audio();
            audio.src = narration.audio;
            this.audio = audio;
            this.file = narration.audio;
            let caption = lines[0] ?? "";
            onCaption(caption);
            // the file failed, stalled or never started: go on as captions from the line on screen
            const fallBack = () => {
                if (token !== this.token || ended || this.audio !== audio)
                    return;
                audio.onended = audio.ontimeupdate = audio.onerror = audio.onstalled = null;
                audio.pause();
                this.audio = null;
                this.file = null;
                const from = Math.max(0, lines.indexOf(caption));
                this.captionsOnly(lines.slice(from), token, onCaption, done);
            };
            audio.onended = done;
            audio.onerror = fallBack;
            this.guards.push(setTimeout(() => {
                if (audio.currentTime === 0)
                    fallBack();
            }, START_TIMEOUT_MS));
            // whatever happens, a play never outlasts its length by much
            const lengthMs = (narration.duration_s ?? lines.reduce((n, l) => n + readingMs(l) / 1000, 0)) * 1000;
            this.guards.push(setTimeout(() => done(), lengthMs + START_TIMEOUT_MS + 4000));
            void this.cues(narration).then((cues) => {
                if (!cues || token !== this.token)
                    return;
                audio.ontimeupdate = () => {
                    const now = audio.currentTime;
                    const c = cues.find((x) => now >= x.start && now < x.end) ?? cues.findLast((x) => now >= x.start);
                    if (c && c.text !== caption) {
                        caption = c.text;
                        onCaption(c.text);
                    }
                };
            });
            audio.play().catch(() => {
                if (token !== this.token)
                    return;
                fallBack();
            });
            return;
        }
        if (!("speechSynthesis" in window) || this.muted) {
            this.captionsOnly(lines, token, onCaption, done);
            return;
        }
        let i = 0;
        const next = () => {
            if (token !== this.token)
                return;
            const line = lines[i++];
            if (line === undefined)
                return done();
            onCaption(line);
            const words = line.split(/\s+/).length;
            const u = new SpeechSynthesisUtterance(line);
            u.rate = 0.95;
            const began = Date.now();
            const minMs = 600 + words * 300; // reading pace, so captions stay up if the voice is silent
            let moved = false;
            const advance = (wait) => {
                if (moved)
                    return;
                moved = true;
                this.timer = setTimeout(next, wait);
            };
            // Safety net: some browsers never fire onend.
            const guard = setTimeout(() => advance(0), 4000 + words * 600);
            u.onend = u.onerror = () => {
                clearTimeout(guard);
                advance(Math.max(0, minMs - (Date.now() - began)));
            };
            speechSynthesis.speak(u);
        };
        next();
    }
    cues(narration) {
        const path = narration.cues;
        if (!path)
            return Promise.resolve(null);
        let p = this.cueCache.get(path);
        if (!p) {
            p = this.assets
                .json(path)
                .then((x) => x)
                .catch(() => null);
            this.cueCache.set(path, p);
        }
        return p;
    }
    captionsOnly(lines, token, onCaption, done) {
        let i = 0;
        const next = () => {
            if (token !== this.token)
                return;
            const line = lines[i++];
            if (line === undefined)
                return done();
            onCaption(line);
            this.timer = setTimeout(next, readingMs(line));
        };
        next();
    }
}
