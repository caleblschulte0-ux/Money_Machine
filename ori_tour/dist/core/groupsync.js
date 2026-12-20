// Listening together: one phone leads the tour, the others hear the same
// narration at the same moment and see the same scene. The leader's phone
// runs the real tour (GPS, facing, stand-still rules); a follower runs no
// engine of its own, it mirrors the leader.
//
// The wire is a GroupLink port (the web port uses WebRTC data channels; a
// glasses port would use its own radio). Over it:
//   ping/pong  NTP-style clock exchange; the follower keeps the leader's clock
//              (estimateOffset, groupaudio.ts) from its least-delayed samples
//   state      the leader, several times a second and on every change: the stop,
//              whether its scene is up, the caption, and where in which audio
//              file it is, stamped with the leader's clock
// A follower extrapolates the leader's position to "now" in the leader's
// clock and closes any gap with catchUp (a rate change too small to hear, or a
// jump when far out). Everything is decided here; a port only moves bytes,
// plays a file and draws.
import { catchUp, estimateOffset } from "./groupaudio.js";
export const GROUP_PROTOCOL = "ori.group/1";
/** How often the leader says where it is, ms. */
export const STATE_EVERY_MS = 400;
/** How often a follower re-measures the clock, ms. */
export const PING_EVERY_MS = 1500;
/** Clock samples kept (the best of them wins). */
export const PING_KEEP = 12;
/** A follower with no word from its leader this long says it lost the group, ms. */
export const LEADER_SILENT_MS = 5000;
/** Is this a message of ours? Anything else on the wire is ignored. */
export function isGroupMessage(x) {
    if (typeof x !== "object" || x === null)
        return false;
    const m = x;
    if (m.p !== GROUP_PROTOCOL)
        return false;
    if (m.k === "ping")
        return typeof m.id === "number" && typeof m.sent === "number";
    if (m.k === "pong")
        return typeof m.id === "number" && typeof m.sent === "number" && typeof m.ref === "number";
    if (m.k === "state") {
        const s = m.state;
        return typeof m.seq === "number" && typeof s === "object" && s !== null && typeof s.at === "number";
    }
    return false;
}
/** Where the leader's audio is at leader-clock time `refNow`, seconds; null when nothing plays. */
export function leaderPosition(s, refNow) {
    if (s.audio == null || s.posS == null)
        return null;
    return s.posS + Math.max(0, refNow - s.at) / 1000;
}
/** The leading phone: answers clock pings, says where it is. */
export class GroupLeader {
    seq = 0;
    off = [];
    link;
    clock;
    snapshot;
    constructor(link, clock, every, snapshot) {
        this.link = link;
        this.clock = clock;
        this.snapshot = snapshot;
        this.off.push(link.onMessage((m, reply) => {
            if (m.k === "ping")
                (reply ?? ((r) => link.send(r)))({
                    p: GROUP_PROTOCOL,
                    k: "pong",
                    id: m.id,
                    sent: m.sent,
                    ref: this.clock.now(),
                });
        }), every(STATE_EVERY_MS, () => this.say()));
    }
    /** Say where we are now (also called on any change, so a follower never waits a tick for a new stop). */
    say() {
        const state = { ...this.snapshot(), at: this.clock.now() };
        this.link.send({ p: GROUP_PROTOCOL, k: "state", seq: ++this.seq, state });
    }
    close() {
        for (const f of this.off.splice(0))
            f();
    }
}
/** A following phone: keeps the leader's clock and plays what the leader plays, where the leader is. */
export class GroupFollower {
    samples = [];
    nextPing = 1;
    last = null;
    lastSeq = -1;
    heardAt = null;
    playing = null;
    drift = null;
    off = [];
    link;
    clock;
    player;
    onChange;
    constructor(link, clock, every, player, onChange = () => { }) {
        this.link = link;
        this.clock = clock;
        this.player = player;
        this.onChange = onChange;
        this.off.push(link.onMessage((m) => this.receive(m)), every(PING_EVERY_MS, () => this.ping()), every(200, () => this.tick()));
        this.ping();
    }
    /** The offset to add to this phone's clock to get the leader's, ms (null until the first pong). */
    get offset() {
        return estimateOffset(this.samples);
    }
    view() {
        const o = this.offset;
        return {
            state: this.last,
            connected: this.heardAt != null && this.clock.now() - this.heardAt < LEADER_SILENT_MS,
            offsetMs: o?.offsetMs ?? null,
            rttMs: o?.rttMs ?? null,
            driftMs: this.drift,
        };
    }
    close() {
        for (const f of this.off.splice(0))
            f();
        this.player.stop();
        this.playing = null;
    }
    ping() {
        this.link.send({ p: GROUP_PROTOCOL, k: "ping", id: this.nextPing++, sent: this.clock.now() });
    }
    receive(m) {
        const now = this.clock.now();
        if (m.k === "pong") {
            this.samples.push({ sentMs: m.sent, refMs: m.ref, receivedMs: now });
            if (this.samples.length > PING_KEEP)
                this.samples.shift();
            return;
        }
        if (m.k !== "state" || m.seq <= this.lastSeq)
            return;
        this.lastSeq = m.seq;
        this.heardAt = now;
        const changed = !this.last ||
            this.last.stopId !== m.state.stopId ||
            this.last.showing !== m.state.showing ||
            this.last.caption !== m.state.caption ||
            this.last.done !== m.state.done;
        this.last = m.state;
        this.sync();
        if (changed)
            this.onChange(this.view());
    }
    tick() {
        this.sync();
        this.onChange(this.view());
    }
    /** Bring this phone's audio to where the leader's is now. */
    sync() {
        const s = this.last;
        const o = this.offset;
        const leaderNow = o ? this.clock.now() + o.offsetMs : null;
        const want = s && leaderNow != null ? leaderPosition(s, leaderNow) : null;
        if (!s || s.audio == null || want == null) {
            if (this.playing) {
                this.player.stop();
                this.playing = null;
            }
            this.drift = null;
            return;
        }
        if (this.playing !== s.audio) {
            this.player.start(s.audio, want);
            this.playing = s.audio;
            this.drift = null;
            return;
        }
        const at = this.player.position();
        if (at == null)
            return; // still loading
        this.drift = Math.round((want - at) * 1000);
        const c = catchUp(at, want);
        if (c.seekTo != null)
            this.player.seek(c.seekTo);
        this.player.setRate(c.rate);
    }
}
