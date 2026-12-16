// The per-frame wiring every head-worn port shares (Snap Specs in Lens Studio,
// the Specs browser, Android XR glasses): one tracking frame in, everything a
// glasses display draws out. It is platform-free, like src/core (same lint
// rules, no DOM, no timers), and it only calls the core; it decides nothing
// the core has not already decided.
//
// On a phone, ar.ts does this wiring inline next to its DOM overlay. On
// glasses there is no DOM overlay (Specs' browser has none; Lens Studio has no
// DOM at all), so the words a phone shows on screen go on one small text panel
// that floats in front of the wearer: the HUD. What it says is decided here,
// once, so every glasses port says the same thing.
//
//   frame(f) -> { figures: what to draw and where (TourFigures),
//                 card:    the stop's scene card in the world (SceneCards),
//                 hud:     the panel's words, and whether to show it }
//
// Safety (ori_tour/CLAUDE.md): pictures only while standing still; a figure
// may stay up at its stop while the wearer walks around it. The HUD carries
// words only (the guide line, a caption), like the Ray-Ban glasses shell; the
// scene card follows the engine's `showing`, which is already still-only.
import { SceneCards } from "./scenecard.js";
export class GlassesLoop {
    session;
    figures;
    cards;
    guideWithScene;
    mode = "none";
    constructor(session, figures, opts = {}) {
        this.session = session;
        this.figures = figures;
        this.cards = opts.cards ?? new SceneCards();
        this.guideWithScene = opts.guideWithScene ?? false;
    }
    /** One tracking frame: call it from the platform's per-frame update, before drawing. */
    frame(f) {
        const st = this.session.engine.state;
        const figures = this.figures.update({
            frame: f,
            fix: st.pos && st.accuracy != null ? { pos: st.pos, accuracy: st.accuracy } : null,
            heading: st.heading,
            headingSteady: st.headingSteady,
            at: st.atStop,
        });
        this.mode = figures.mode;
        const card = this.cards.update({ frame: f, showing: st.showing, at: st.atStop, northYaw: figures.northYaw });
        return { figures, card, hud: this.hud(figures, card) };
    }
    /**
     * A pinch, tap or select from the wearer. Puts the figure down where they
     * look when the stop is waiting for a tap; otherwise, at a stop whose scene
     * is not up, shows it (the same override the phone's "Show scene" is).
     */
    async select() {
        if (this.mode === "tap")
            return (await this.figures.tap()) ? "placed" : "nothing";
        const st = this.session.engine.state;
        if (st.atStop && !st.showing) {
            this.session.force();
            return "forced";
        }
        return "nothing";
    }
    hud(figures, card) {
        const v = this.session.view();
        const caption = v.caption;
        // the figure's prompt wins while the figure needs something from the wearer
        if (figures.prompt && (figures.mode === "tap" || figures.mode === "waiting"))
            return { title: figures.prompt, detail: "", caption, arrow: null, visible: true };
        if (card?.visible && !this.guideWithScene)
            return { title: "", detail: "", caption, arrow: null, visible: caption !== "" };
        return { title: v.guide.title, detail: v.guide.detail, caption, arrow: v.guide.arrow, visible: true };
    }
}
