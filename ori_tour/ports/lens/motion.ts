// How each figure MOVES on Specs: the walk-in (src/core/figures.ts
// arrivalWalk) and the idle, as a pose to draw and two clip weights for a
// Lens AnimationPlayer. Platform-free, so the simulator tests it.
//
// The figure walks straight forward and stops ON the spot the tracker
// anchored: the anchor and the core's pose never move, only the drawn pose
// starts one height behind and closes on it. The walk fades into the idle
// over ARRIVE_BLEND_S, the same as the web port.

import type { FigureView } from "../../src/core/anchoring.ts";
import { ARRIVE_BLEND_S, arrivalWalk, figureById } from "../../src/core/figures.ts";
import type { Clock } from "../../src/core/ports.ts";
import { add, rotate, vec, type Pose } from "../../src/core/space.ts";

export interface FigureDraw {
  view: FigureView;
  /** Where to draw it this frame (metres, tracking space). Equals view.pose once it has arrived. */
  pose: Pose;
  /** Clip name -> weight, 0..1, for the figure's AnimationPlayer. Empty for a still figure. */
  clips: Map<string, number>;
  walking: boolean;
}

export class FigureMotion {
  private readonly born = new Map<string, number>();
  private readonly arrived = new Map<string, number>();
  private readonly clock: Clock;
  private readonly walkIn: boolean;

  constructor(clock: Clock, opts: { walkIn?: boolean } = {}) {
    this.clock = clock;
    this.walkIn = opts.walkIn !== false;
  }

  update(views: readonly FigureView[]): FigureDraw[] {
    const now = this.clock.now();
    const seen = new Set<string>();
    const out: FigureDraw[] = [];
    for (const v of views) {
      seen.add(v.id);
      const info = figureById(v.model);
      // the walk starts the first time the figure is shown, not while it waits for ground
      if (v.visible && !this.born.has(v.id)) this.born.set(v.id, now);
      const born = this.born.get(v.id);
      const walk = this.walkIn && info?.file.walk ? info.file.walk : null;
      const a =
        info && walk && born != null
          ? arrivalWalk(info, v.scale, (now - born) / 1000)
          : { backM: 0, walking: born == null && !!walk && this.walkIn };
      if (!a.walking && born != null && !this.arrived.has(v.id)) this.arrived.set(v.id, now);
      // the figure's -z is its front, so behind is +z in its own frame
      const back = rotate(v.pose.orientation, vec(0, 0, a.backM));
      const pose: Pose = { position: add(v.pose.position, back), orientation: v.pose.orientation };
      const clips = new Map<string, number>();
      const idle = info?.file.idleClip ?? null;
      if (walk) {
        const at = this.arrived.get(v.id);
        const k = at == null ? 1 : Math.max(0, 1 - (now - at) / 1000 / ARRIVE_BLEND_S);
        clips.set(walk.clip, a.walking ? 1 : k);
        if (idle) clips.set(idle, a.walking ? 0 : 1 - k);
      } else if (idle) clips.set(idle, 1);
      out.push({ view: v, pose, clips, walking: a.walking });
    }
    for (const id of [...this.born.keys()])
      if (!seen.has(id)) {
        this.born.delete(id);
        this.arrived.delete(id);
      }
    return out;
  }
}
