// Narration on Specs: an AudioComponent playing the package's pre-generated
// audio (bundled into the Lens as AudioTrackAssets), captions stepped from the
// package's cue files by the component's playback position. With no track for
// a stop, or muted, the captions alone run at reading pace (core/text.ts), as
// the porting contract asks. onEnd is called exactly once per play().
//
// Snap: Specs defaults every AudioComponent to LowPower playback, which adds
// some latency and saves battery: right for narration. Set it in OriTour.ts.

import type { AudioPort, Clock, Scheduler, Unsubscribe } from "../../src/core/ports.ts";
import { readingMs, sentences } from "../../src/core/text.ts";
import type { CaptionCue, Narration } from "../../src/core/types.ts";
import type { LensAudioComponent } from "./lens.ts";

export interface LensAudioOptions {
  component: LensAudioComponent;
  /** The bundled AudioTrackAsset for a narration's audio path, or null. */
  track: (audioPath: string) => unknown;
  /** The cue list for a narration's cues path (bundled JSON), or null. */
  cues: (cuesPath: string) => CaptionCue[] | null;
  clock: Clock;
  scheduler: Scheduler;
}

/** A track that has not started playing this long after play() is treated as missing. */
const NEVER_STARTED_MS = 3000;

export class LensAudio implements AudioPort {
  muted = false;
  private readonly o: LensAudioOptions;
  private token = 0;
  private stopTimer: Unsubscribe | null = null;
  private onCaption: (text: string) => void = () => {};

  constructor(o: LensAudioOptions) {
    this.o = o;
  }

  stop(): void {
    this.token++;
    this.stopTimer?.();
    this.stopTimer = null;
    if (this.o.component.isPlaying()) this.o.component.stop(false);
    this.onCaption("");
  }

  play(narration: Narration, onCaption: (text: string) => void, onEnd: () => void): void {
    this.stop();
    this.onCaption = onCaption;
    const token = this.token;
    let ended = false;
    const done = (): void => {
      if (token !== this.token || ended) return;
      ended = true;
      this.stopTimer?.();
      this.stopTimer = null;
      onCaption("");
      onEnd();
    };
    const lines = sentences(narration.text);
    const track = narration.audio && !this.muted ? this.o.track(narration.audio) : null;
    if (track == null) return this.captionsOnly(lines, token, onCaption, done);

    const c = this.o.component;
    c.audioTrack = track;
    c.play(1);
    const cues = narration.cues ? this.o.cues(narration.cues) : null;
    let shown = lines[0] ?? "";
    onCaption(shown);
    let started = false;
    const t0 = this.o.clock.now();
    // poll ~10 times a second: caption by position, end when the track stops
    this.stopTimer = this.o.scheduler.every(100, () => {
      if (token !== this.token) return;
      const playing = c.isPlaying();
      if (playing) started = true;
      if (started && !playing) return done();
      if (!started && this.o.clock.now() - t0 > NEVER_STARTED_MS) {
        // the track never started (missing, refused): captions at reading pace instead
        this.stopTimer?.();
        return this.captionsOnly(lines, token, onCaption, done);
      }
      if (!cues) return;
      const now = c.position;
      const cue = cues.find((x) => now >= x.start && now < x.end) ?? cues.findLast((x) => now >= x.start);
      if (cue && cue.text !== shown) {
        shown = cue.text;
        onCaption(shown);
      }
    });
  }

  private captionsOnly(lines: string[], token: number, onCaption: (t: string) => void, done: () => void): void {
    let i = 0;
    let until = 0;
    const next = (): void => {
      const line = lines[i++];
      if (line === undefined) return done();
      onCaption(line);
      until = this.o.clock.now() + readingMs(line);
    };
    next();
    this.stopTimer = this.o.scheduler.every(100, () => {
      if (token === this.token && this.o.clock.now() >= until) next();
    });
  }
}
