// The wearer's text panel on Specs: three Text components (title, detail,
// caption) on one SceneObject that OriTour.ts keeps a little below eye line
// in front of the wearer (Snap's design guidance: keep UI out of the line of
// sight to what the wearer looks at). It draws the GlassesLoop's HudText and
// decides nothing.
//
// It is also the core's Display: TourSession renders a ViewModel on every
// change, but on glasses the panel is drawn from HudText each frame instead,
// so render() only keeps notices. Notices ("Stop 1 done") show for a few
// seconds in the detail line.

import type { Clock, Display } from "../../src/core/ports.ts";
import type { ViewModel } from "../../src/core/view.ts";
import type { HudText } from "../../src/core/glassesloop.ts";
import type { LensText } from "./lens.ts";

export interface LensPanel {
  title: LensText;
  detail: LensText;
  caption: LensText;
  /** Shows or hides the whole panel. */
  setEnabled(on: boolean): void;
}

const ARROWS = ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"];

/** A turn as an arrow character (+ right), or "" for none. */
export function arrowChar(deg: number | null): string {
  if (deg == null) return "";
  const i = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return ARROWS[i] ?? "";
}

export class LensDisplay implements Display {
  private readonly panel: LensPanel;
  private readonly clock: Clock;
  private notice: { text: string; until: number } | null = null;
  view: ViewModel | null = null;

  constructor(panel: LensPanel, clock: Clock) {
    this.panel = panel;
    this.clock = clock;
  }

  render(view: ViewModel): void {
    this.view = view;
  }

  notify(text: string): void {
    this.notice = { text, until: this.clock.now() + 4000 };
  }

  /** Draw this frame's words. */
  draw(hud: HudText): void {
    const notice = this.notice && this.clock.now() < this.notice.until ? this.notice.text : null;
    const arrow = arrowChar(hud.arrow);
    this.panel.title.text = arrow ? `${arrow}  ${hud.title}` : hud.title;
    this.panel.detail.text = notice ?? hud.detail;
    this.panel.caption.text = hud.caption;
    this.panel.title.setEnabled(hud.title !== "");
    this.panel.detail.setEnabled((notice ?? hud.detail) !== "");
    this.panel.caption.setEnabled(hud.caption !== "");
    this.panel.setEnabled(hud.visible || notice != null);
  }
}
