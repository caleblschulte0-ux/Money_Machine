// The ORI tour as a Lens on Snap Specs. Attach to one SceneObject in a Lens
// Studio project made by tools/export_lens.mjs (docs/GLASSES_PORT.md walks
// through it). Everything that decides anything is in ../runtime.ts and the
// core; this file only finds the Lens objects, hands them over, and draws.
//
// WRITTEN WITHOUT LENS STUDIO OR A PAIR OF SPECS. Every Lens API name here is
// from Snap's documentation and official samples, checked 2026-12-15 against
// github.com/specs-devs/samples and github.com/lens-studio-devs/ls-extensions;
// none has been compiled by Lens Studio or run on a device. The first job on a
// machine with Lens Studio is to let its type checker read this file and fix
// what it reports (docs/GLASSES_PORT.md, "first hour").

import { createSpecsTour, lensPlacement, type SpecsTour } from "../runtime.ts";
import type {
  LensAnchor,
  LensAnchorSession,
  LensAnchorState,
  LensLocatedAt,
  LensQuat,
  LensTrackedAnchor,
  LensVec3,
} from "../lens.ts";
import type { FigureView } from "../../../src/core/anchoring.ts";
import type { SceneCardView } from "../../../src/core/scenecard.ts";

// Declares the location permission (Snap: "permission declaration, top of script").
require("LensStudio:RawLocationModule");

const v3 = (v: LensVec3): vec3 => new vec3(v.x, v.y, v.z);
const q4 = (q: LensQuat): quat => new quat(q.w, q.x, q.y, q.z);

@component
export class OriTour extends BaseScriptComponent {
  /** The Specs camera (the wearer's head). */
  @input camera!: SceneObject;
  /** The wearer's text panel: a SceneObject with three Text children. */
  @input panel!: SceneObject;
  @input panelTitle!: Text;
  @input panelDetail!: Text;
  @input panelCaption!: Text;
  @input narration!: AudioComponent;
  /** Package text files and the paths they stand for (same order). */
  @input textFiles!: TextAsset[];
  @input textPaths!: string[];
  /** Narration tracks and their package paths (same order). */
  @input tracks!: AudioTrackAsset[];
  @input trackPaths!: string[];
  /** One prefab per figure model id (same order): the glb imported at true size, feet at y = 0, front to -z. */
  @input figurePrefabs!: ObjectPrefab[];
  @input figureIds!: string[];
  /** The scene card: a prefab with Text children named "Kicker", "Title", "Body", "Flag". */
  @input cardPrefab!: ObjectPrefab;
  /** Custom Locations (LocatedAtComponents) and their published Location IDs (same order). May be empty. */
  @input locatedAt!: LocatedAtComponent[];
  @input locationIds!: string[];
  @input tourBase: string = "content/falls-park/";
  /** First device run: set if turning right makes the compass heading go down. */
  @input flipHeading: boolean = false;

  private tour: SpecsTour | null = null;
  private readonly figures = new Map<string, SceneObject>();
  private card: { obj: SceneObject; stopId: string } | null = null;

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => void this.boot());
    this.createEvent("UpdateEvent").bind(() => this.frame());
  }

  /** Wire a pinch to this (an Interaction Kit button, or a pinch on nothing): places the figure, or shows the scene. */
  onPinch(): void {
    void this.tour?.select();
  }

  private async boot(): Promise<void> {
    const location = GeoLocation.createLocationService();
    location.accuracy = GeoLocationAccuracy.Navigation;

    const worldQuery = require("LensStudio:WorldQueryModule");
    const hitOptions = HitTestSessionOptions.create();
    hitOptions.filter = true;
    const hitSession = worldQuery.createHitTestSessionWithOptions(hitOptions);
    hitSession.start?.();

    this.narration.playbackMode = Audio.PlaybackMode.LowPower;

    const files = new Map<string, string>();
    this.textPaths.forEach((p, i) => {
      const a = this.textFiles[i];
      if (a) files.set(p, a.text);
    });
    const tracks = new Map<string, unknown>();
    this.trackPaths.forEach((p, i) => {
      const t = this.tracks[i];
      if (t) tracks.set(p, t);
    });

    this.tour = await createSpecsTour({
      nowMs: () => getTime() * 1000,
      base: this.tourBase,
      files,
      tracks,
      camera: this.camera.getTransform(),
      location,
      headingOf: (q) => GeoLocation.getNorthAlignedHeading(q4(q)),
      flipHeading: this.flipHeading,
      hits: {
        hitTest: (from, to, cb) =>
          hitSession.hitTest(v3(from), v3(to), (hit: { position: vec3; normal: vec3 } | null) =>
            cb(hit ? { position: hit.position, normal: hit.normal } : null),
          ),
      },
      anchors: await this.openAnchors(),
      locations: this.locations(),
      store: global.persistentStorageSystem.store,
      panel: {
        title: this.textOf(this.panelTitle),
        detail: this.textOf(this.panelDetail),
        caption: this.textOf(this.panelCaption),
        setEnabled: (on) => (this.panel.enabled = on),
      },
      audio: this.narration,
    });
    await this.tour.start();
  }

  private frame(): void {
    const t = this.tour;
    if (!t) return;
    const f = t.update();
    this.drawFigures(f.figures.stage.figures);
    this.drawCard(f.card);
  }

  private drawFigures(views: readonly FigureView[]): void {
    const seen = new Set<string>();
    for (const v of views) {
      seen.add(v.id);
      let obj = this.figures.get(v.id);
      if (!obj) {
        const prefab = this.figurePrefabs[this.figureIds.indexOf(v.model)];
        if (!prefab) continue; // no prefab for this model in the Lens: say so in the readme, never draw something else
        obj = prefab.instantiate(null);
        this.figures.set(v.id, obj);
      }
      const p = lensPlacement(v.pose);
      const tr = obj.getTransform();
      tr.setWorldPosition(v3(p.position));
      tr.setWorldRotation(q4(p.rotation));
      tr.setLocalScale(new vec3(v.scale, v.scale, v.scale));
      obj.enabled = v.visible;
    }
    for (const [id, obj] of this.figures)
      if (!seen.has(id)) {
        obj.destroy();
        this.figures.delete(id);
      }
  }

  private drawCard(view: SceneCardView | null): void {
    if (!view) {
      if (this.card) this.card.obj.enabled = false;
      return;
    }
    if (!this.card || this.card.stopId !== view.card.stopId) {
      this.card?.obj.destroy();
      const obj = this.cardPrefab.instantiate(null);
      const set = (name: string, text: string): void => {
        for (let i = 0; i < obj.getChildrenCount(); i++) {
          const c = obj.getChild(i);
          if (c.name === name) (c.getComponent("Component.Text") as Text).text = text;
        }
      };
      const c = view.card;
      set("Kicker", c.kicker);
      set("Title", c.title);
      set("Body", c.rows.map((r) => (r.lead ? `${r.lead}  ${r.text}` : r.text)).join("\n"));
      set("Flag", c.credit ? `${c.credit}\n${c.flag}` : c.flag);
      this.card = { obj, stopId: c.stopId };
    }
    const p = lensPlacement(view.pose);
    const tr = this.card.obj.getTransform();
    tr.setWorldPosition(v3(p.position));
    tr.setWorldRotation(q4(p.rotation));
    this.card.obj.enabled = view.visible;
  }

  private textOf(t: Text): { text: string; setEnabled(on: boolean): void } {
    return {
      get text() {
        return t.text;
      },
      set text(v: string) {
        t.text = v;
      },
      setEnabled: (on) => (t.sceneObject.enabled = on),
    };
  }

  private locations(): LensLocatedAt[] {
    return this.locatedAt.map((c, i) => {
      let found = global.deviceInfoSystem.isEditor(); // Snap: the editor never localizes; treat it as found
      c.onFound.add(() => (found = true));
      c.onLost.add(() => (found = false));
      return {
        locationId: this.locationIds[i] ?? "",
        found: () => found,
        transform: c.getSceneObject().getTransform(),
      };
    });
  }

  /** AnchorModule (Lens Studio 5.25+). Null where it cannot open: figures are then held by tracking alone. */
  private async openAnchors(): Promise<LensAnchorSession | undefined> {
    try {
      const module = require("LensStudio:AnchorModule");
      const options = new AnchorModule.AnchorSessionOptions();
      options.area = "ori-tour";
      const session = await module.openSession(options);
      const S = AnchorModule.AnchorTrackingState;
      const toState = (s: unknown): LensAnchorState =>
        s === S.Tracking
          ? "tracking"
          : s === S.Lost
            ? "lost"
            : s === S.Ready
              ? "ready"
              : s === S.Error
                ? "error"
                : "initializing";
      return {
        createWorldAnchor: (position, rotation) =>
          session.createWorldAnchor(mat4.compose(v3(position), q4(rotation), vec3.one())) as Promise<LensAnchor>,
        saveAnchor: (a) => session.saveAnchor(a) as Promise<void>,
        resolveAnchor: (id) => session.resolveAnchor(id) as Promise<LensAnchor>,
        deleteAnchor: (a) => session.deleteAnchor(a) as Promise<void>,
        track: (anchor): LensTrackedAnchor => {
          const obj = global.scene.createSceneObject("ORI anchor");
          const comp = obj.createComponent("Component.AnchorComponent");
          let state: LensAnchorState = "initializing";
          comp.onStateChanged.add((s: unknown) => (state = toState(s)));
          comp.anchor = anchor;
          return { transform: obj.getTransform(), state: () => state, destroy: () => obj.destroy() };
        },
      };
    } catch {
      return undefined;
    }
  }
}
