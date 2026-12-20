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

import { catchUp, estimateOffset, type ClockSample } from "./groupaudio.ts";
import type { Clock, Unsubscribe } from "./ports.ts";

export const GROUP_PROTOCOL = "ori.group/1";
/** How often the leader says where it is, ms. */
export const STATE_EVERY_MS = 400;
/** How often a follower re-measures the clock, ms. */
export const PING_EVERY_MS = 1500;
/** Clock samples kept (the best of them wins). */
export const PING_KEEP = 12;
/** A follower with no word from its leader this long says it lost the group, ms. */
export const LEADER_SILENT_MS = 5000;

/** What the leader is doing, as one snapshot. */
export interface LeaderState {
  /** The tour package folder (content/<tour>/), so a follower can draw its scenes. */
  tour: string;
  /** The stop the group is at, or null between stops. */
  stopId: string | null;
  /** The stop's scene is up (the leader is still and facing). */
  showing: boolean;
  /** The caption line on the leader's screen ("" for none). */
  caption: string;
  /** The narration audio file playing (package-relative), or null. */
  audio: string | null;
  /** Seconds into that file, when it was sampled; null when not playing. */
  posS: number | null;
  /** Leader's clock when posS was sampled, ms. */
  at: number;
  /** The tour is over. */
  done: boolean;
}

export type GroupMessage =
  | { p: typeof GROUP_PROTOCOL; k: "ping"; id: number; sent: number }
  | { p: typeof GROUP_PROTOCOL; k: "pong"; id: number; sent: number; ref: number }
  | { p: typeof GROUP_PROTOCOL; k: "state"; seq: number; state: LeaderState };

/** Moves messages between the phones of one group. A port implements it. */
export interface GroupLink {
  /** To everyone else in the group. */
  send(m: GroupMessage): void;
  /** `reply` answers only the phone that sent `m`, where the link can tell. */
  onMessage(fn: (m: GroupMessage, reply?: (r: GroupMessage) => void) => void): Unsubscribe;
}

/** Plays one narration file at a position, and reports and corrects where it is. A port implements it. */
export interface SyncPlayer {
  /** Load and start `audio` at `atS` seconds. */
  start(audio: string, atS: number): void;
  /** Seconds into the current file, or null when nothing is playing (or it has not started yet). */
  position(): number | null;
  setRate(rate: number): void;
  seek(s: number): void;
  stop(): void;
}

/** Is this a message of ours? Anything else on the wire is ignored. */
export function isGroupMessage(x: unknown): x is GroupMessage {
  if (typeof x !== "object" || x === null) return false;
  const m = x as Record<string, unknown>;
  if (m.p !== GROUP_PROTOCOL) return false;
  if (m.k === "ping") return typeof m.id === "number" && typeof m.sent === "number";
  if (m.k === "pong") return typeof m.id === "number" && typeof m.sent === "number" && typeof m.ref === "number";
  if (m.k === "state") {
    const s = m.state as Record<string, unknown> | null;
    return typeof m.seq === "number" && typeof s === "object" && s !== null && typeof s.at === "number";
  }
  return false;
}

/** Where the leader's audio is at leader-clock time `refNow`, seconds; null when nothing plays. */
export function leaderPosition(s: LeaderState, refNow: number): number | null {
  if (s.audio == null || s.posS == null) return null;
  return s.posS + Math.max(0, refNow - s.at) / 1000;
}

/** The leading phone: answers clock pings, says where it is. */
export class GroupLeader {
  private seq = 0;
  private readonly off: Unsubscribe[] = [];
  private readonly link: GroupLink;
  private readonly clock: Clock;
  private readonly snapshot: () => Omit<LeaderState, "at">;

  constructor(
    link: GroupLink,
    clock: Clock,
    every: (ms: number, fn: () => void) => Unsubscribe,
    snapshot: () => Omit<LeaderState, "at">,
  ) {
    this.link = link;
    this.clock = clock;
    this.snapshot = snapshot;
    this.off.push(
      link.onMessage((m, reply) => {
        if (m.k === "ping")
          (reply ?? ((r: GroupMessage) => link.send(r)))({
            p: GROUP_PROTOCOL,
            k: "pong",
            id: m.id,
            sent: m.sent,
            ref: this.clock.now(),
          });
      }),
      every(STATE_EVERY_MS, () => this.say()),
    );
  }

  /** Say where we are now (also called on any change, so a follower never waits a tick for a new stop). */
  say(): void {
    const state: LeaderState = { ...this.snapshot(), at: this.clock.now() };
    this.link.send({ p: GROUP_PROTOCOL, k: "state", seq: ++this.seq, state });
  }

  close(): void {
    for (const f of this.off.splice(0)) f();
  }
}

export interface FollowerView {
  /** The leader's latest state, or null before the first. */
  state: LeaderState | null;
  /** Heard from the leader recently. */
  connected: boolean;
  /** Estimated clock offset to the leader and the round trip it came from, ms. */
  offsetMs: number | null;
  rttMs: number | null;
  /** How far this phone's audio is from the leader's, ms (+ = behind), last measured. */
  driftMs: number | null;
}

/** A following phone: keeps the leader's clock and plays what the leader plays, where the leader is. */
export class GroupFollower {
  private samples: ClockSample[] = [];
  private nextPing = 1;
  private last: LeaderState | null = null;
  private lastSeq = -1;
  private heardAt: number | null = null;
  private playing: string | null = null;
  private drift: number | null = null;
  private readonly off: Unsubscribe[] = [];
  private readonly link: GroupLink;
  private readonly clock: Clock;
  private readonly player: SyncPlayer;
  private readonly onChange: (v: FollowerView) => void;

  constructor(
    link: GroupLink,
    clock: Clock,
    every: (ms: number, fn: () => void) => Unsubscribe,
    player: SyncPlayer,
    onChange: (v: FollowerView) => void = () => {},
  ) {
    this.link = link;
    this.clock = clock;
    this.player = player;
    this.onChange = onChange;
    this.off.push(
      link.onMessage((m) => this.receive(m)),
      every(PING_EVERY_MS, () => this.ping()),
      every(200, () => this.tick()),
    );
    this.ping();
  }

  /** The offset to add to this phone's clock to get the leader's, ms (null until the first pong). */
  get offset(): { offsetMs: number; rttMs: number } | null {
    return estimateOffset(this.samples);
  }

  view(): FollowerView {
    const o = this.offset;
    return {
      state: this.last,
      connected: this.heardAt != null && this.clock.now() - this.heardAt < LEADER_SILENT_MS,
      offsetMs: o?.offsetMs ?? null,
      rttMs: o?.rttMs ?? null,
      driftMs: this.drift,
    };
  }

  close(): void {
    for (const f of this.off.splice(0)) f();
    this.player.stop();
    this.playing = null;
  }

  private ping(): void {
    this.link.send({ p: GROUP_PROTOCOL, k: "ping", id: this.nextPing++, sent: this.clock.now() });
  }

  private receive(m: GroupMessage): void {
    const now = this.clock.now();
    if (m.k === "pong") {
      this.samples.push({ sentMs: m.sent, refMs: m.ref, receivedMs: now });
      if (this.samples.length > PING_KEEP) this.samples.shift();
      return;
    }
    if (m.k !== "state" || m.seq <= this.lastSeq) return;
    this.lastSeq = m.seq;
    this.heardAt = now;
    const changed =
      !this.last ||
      this.last.stopId !== m.state.stopId ||
      this.last.showing !== m.state.showing ||
      this.last.caption !== m.state.caption ||
      this.last.done !== m.state.done;
    this.last = m.state;
    this.sync();
    if (changed) this.onChange(this.view());
  }

  private tick(): void {
    this.sync();
    this.onChange(this.view());
  }

  /** Bring this phone's audio to where the leader's is now. */
  private sync(): void {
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
    if (at == null) return; // still loading
    this.drift = Math.round((want - at) * 1000);
    const c = catchUp(at, want);
    if (c.seekTo != null) this.player.seek(c.seekTo);
    this.player.setRate(c.rate);
  }
}
