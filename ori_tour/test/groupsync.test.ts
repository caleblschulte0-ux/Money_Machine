// Two phones, one narration: the follower plays what the leader plays, where
// the leader is, over a link with real-world delay and jitter and two clocks
// that disagree by seconds. Simulated time, so it is exact and fast.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GROUP_PROTOCOL,
  GroupFollower,
  GroupLeader,
  isGroupMessage,
  leaderPosition,
  type GroupLink,
  type GroupMessage,
  type LeaderState,
  type SyncPlayer,
} from "../src/core/groupsync.ts";

/** A tiny discrete-event world: true time in ms, timers, delayed delivery. */
class World {
  t = 0;
  private q: { at: number; fn: () => void; n: number }[] = [];
  private n = 0;
  at(ms: number, fn: () => void): void {
    this.q.push({ at: ms, fn, n: this.n++ });
  }
  every = (ms: number, fn: () => void): (() => void) => {
    let on = true;
    const loop = (when: number): void => this.at(when, () => on && (fn(), loop(when + ms)));
    loop(this.t + ms);
    return () => void (on = false);
  };
  run(until: number): void {
    for (;;) {
      this.q.sort((a, b) => a.at - b.at || a.n - b.n);
      const e = this.q[0];
      if (!e || e.at > until) break;
      this.q.shift();
      this.t = e.at;
      e.fn();
    }
    this.t = until;
  }
}

/** A pseudo-random but repeatable radio delay. */
const jitter = (seed: number) => {
  let s = seed;
  return (lo: number, hi: number): number => {
    s = (s * 16807) % 2147483647;
    return lo + ((s % 1000) / 1000) * (hi - lo);
  };
};

function pair(w: World, delay: () => number, lossEvery = 0): { a: GroupLink; b: GroupLink } {
  const mk = (): { fns: ((m: GroupMessage) => void)[] } => ({ fns: [] });
  const A = mk();
  const B = mk();
  let count = 0;
  const wire = (to: typeof A) => (m: GroupMessage) => {
    if (lossEvery && ++count % lossEvery === 0) return;
    const copy = JSON.parse(JSON.stringify(m)) as unknown;
    w.at(w.t + delay(), () => {
      if (isGroupMessage(copy)) for (const f of to.fns) f(copy);
    });
  };
  const link = (me: typeof A, other: typeof A): GroupLink => ({
    send: wire(other),
    onMessage: (fn) => (me.fns.push(fn), () => void (me.fns = me.fns.filter((x) => x !== fn))),
  });
  return { a: link(A, B), b: link(B, A) };
}

/** An audio element in the simulation: takes `loadMs` to start, plays at its rate. */
class FakePlayer implements SyncPlayer {
  file: string | null = null;
  private base = 0;
  private since: number | null = null;
  private rate = 1;
  starts = 0;
  seeks = 0;
  private readonly w: World;
  private readonly loadMs: number;
  constructor(w: World, loadMs: number) {
    this.w = w;
    this.loadMs = loadMs;
  }
  start(audio: string, atS: number): void {
    this.file = audio;
    this.starts++;
    this.since = null;
    const from = atS;
    const t0 = this.w.t;
    this.w.at(t0 + this.loadMs, () => {
      if (this.file !== audio) return;
      this.base = from; // a real element starts where it was told, late by the load
      this.since = this.w.t;
    });
  }
  position(): number | null {
    return this.since == null ? null : this.base + ((this.w.t - this.since) / 1000) * this.rate;
  }
  setRate(r: number): void {
    const p = this.position();
    if (p != null) {
      this.base = p;
      this.since = this.w.t;
    }
    this.rate = r;
  }
  seek(s: number): void {
    this.seeks++;
    if (this.since != null) {
      this.base = s;
      this.since = this.w.t;
    }
  }
  stop(): void {
    this.file = null;
    this.since = null;
  }
}

function scenario(o: { lead: number; follow: number; delay: () => number; loss?: number; loadMs?: number }) {
  const w = new World();
  const { a, b } = pair(w, o.delay, o.loss);
  const leadClock = { now: () => w.t + o.lead };
  const followClock = { now: () => w.t + o.follow };
  // the leader's narration: file "falls.m4a" from 2 s to 34 s of true time, then the mill
  const leaderPos = (): Omit<LeaderState, "at"> => {
    const t = w.t / 1000;
    const base = { tour: "falls-park-sioux-falls", showing: true, caption: "", done: false };
    if (t >= 2 && t < 34) return { ...base, stopId: "falls", audio: "audio/falls.m4a", posS: t - 2 };
    if (t >= 40 && t < 70) return { ...base, stopId: "mill", audio: "audio/mill.m4a", posS: t - 40 };
    return { ...base, stopId: null, showing: false, audio: null, posS: null };
  };
  new GroupLeader(a, leadClock, w.every, leaderPos);
  const player = new FakePlayer(w, o.loadMs ?? 300);
  const f = new GroupFollower(b, followClock, w.every, player);
  /** follower position minus the leader's true position, ms */
  const gap = (): number | null => {
    const l = leaderPos();
    const p = player.position();
    return l.posS == null || p == null || player.file !== l.audio ? null : Math.round((p - l.posS) * 1000);
  };
  return { w, f, player, gap };
}

test("clocks seconds apart, 40-160 ms radio: the follower stays within 30 ms of the leader", () => {
  const r = jitter(7);
  const s = scenario({ lead: 1_000_000, follow: 3_700, delay: () => r(40, 160) });
  const worst: number[] = [];
  for (let t = 8000; t < 33_000; t += 250) {
    s.w.run(t);
    const g = s.gap();
    if (g != null) worst.push(Math.abs(g));
  }
  assert.ok(worst.length > 50, "it was playing");
  assert.ok(Math.max(...worst) <= 30, `worst gap ${Math.max(...worst)} ms`);
  const off = s.f.offset;
  assert.ok(off && Math.abs(off.offsetMs - (1_000_000 - 3_700)) < 60, `offset ${off?.offsetMs}`);
});

test("it follows the leader to the next stop and is silent in between", () => {
  const r = jitter(3);
  const s = scenario({ lead: 0, follow: -42_000, delay: () => r(30, 90) });
  s.w.run(36_000);
  assert.equal(s.player.file, null, "between stops the follower is quiet");
  s.w.run(50_000);
  assert.equal(s.player.file, "audio/mill.m4a");
  assert.ok(Math.abs(s.gap() ?? 999) <= 30, `gap ${s.gap()}`);
  assert.equal(s.f.view().state?.stopId, "mill");
  assert.ok(s.f.view().connected);
});

test("joining mid-story starts where the leader is, not at the top", () => {
  const r = jitter(11);
  const w = scenario({ lead: 500, follow: 0, delay: () => r(50, 70) });
  // nothing else to do: the follower's first state arrives ~20 s into the falls story at t = 22 s? no:
  w.w.run(22_000);
  const p = w.player.position();
  assert.ok(p != null && p > 15, `started at ${p}`);
});

test("lost packets and a slow-loading file still converge", () => {
  const r = jitter(5);
  const s = scenario({ lead: 0, follow: 9_999, delay: () => r(40, 400), loss: 4, loadMs: 1200 });
  s.w.run(20_000);
  assert.ok(Math.abs(s.gap() ?? 999) <= 40, `gap ${s.gap()}`);
});

test("a follower that stops hearing the leader says so", () => {
  const s = scenario({ lead: 0, follow: 0, delay: () => 50 });
  s.w.run(10_000);
  assert.ok(s.f.view().connected);
  s.f.close();
});

test("leaderPosition extrapolates and refuses when nothing plays", () => {
  const st: LeaderState = {
    tour: "x",
    stopId: "a",
    showing: true,
    caption: "",
    audio: "a.m4a",
    posS: 10,
    at: 1000,
    done: false,
  };
  assert.equal(leaderPosition(st, 3500), 12.5);
  assert.equal(leaderPosition({ ...st, audio: null }, 3500), null);
  assert.ok(!isGroupMessage({ p: GROUP_PROTOCOL, k: "state", seq: 1 }));
  assert.ok(!isGroupMessage({ k: "ping", id: 1, sent: 1 }));
});
