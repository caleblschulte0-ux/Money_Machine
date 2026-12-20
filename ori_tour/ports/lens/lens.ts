// The slice of the Lens Studio scripting API the Specs port uses, as plain
// interfaces. The adapters in this folder are written against these, not
// against Lens Studio's ambient globals, for two reasons:
//
//   1. They run here, headless, against a fake Specs (test/fakelens.ts), so
//      the port is tested in CI without a pair of glasses or Lens Studio.
//   2. Every Lens API the port depends on is listed in one place. When Lens
//      Studio is installed, check each name below against the project's
//      installed StudioLib.d.ts (Snap: "the installed type definitions own
//      the API surface"). The names come from Snap's documentation and its
//      official samples (github.com/specs-devs/samples) and agent skills
//      (github.com/lens-studio-devs/ls-extensions), read 2026-12-15; none has
//      been run on a device by ORI.
//
// Only OriTour.ts (the Lens component) touches the real globals; it hands real
// objects to the adapters, and the real objects satisfy these interfaces
// structurally.

/** Lens `vec3`. Lens Studio world units are CENTIMETRES (to verify: a 1 m cube looks 1 m on Specs). */
export interface LensVec3 {
  x: number;
  y: number;
  z: number;
}

/** Lens `quat`. */
export interface LensQuat {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** Lens `Transform` (sceneObject.getTransform()). */
export interface LensTransform {
  getWorldPosition(): LensVec3;
  getWorldRotation(): LensQuat;
}

/** Lens `GeoPosition` (from LocationService.getCurrentPosition). */
export interface LensGeoPosition {
  latitude: number;
  longitude: number;
  horizontalAccuracy: number;
  /** "FUSED_LOCATION" at Navigation accuracy. */
  locationSource?: string;
}

/** A Lens event: `event.add(callback)`. */
export interface LensEvent<T> {
  add(cb: (value: T) => void): unknown;
}

/**
 * Lens `LocationService` from `GeoLocation.createLocationService()`, with
 * `accuracy = GeoLocationAccuracy.Navigation` (Snap: Navigation is the mode for
 * AR placement). Needs `require("LensStudio:RawLocationModule")`, the wearer
 * logged in and paired to the Specs app, location permission, and internet.
 */
export interface LensLocationService {
  getCurrentPosition(ok: (pos: LensGeoPosition) => void, err: (message: string) => void): void;
  /** North-aligned orientation; GeoLocation.getNorthAlignedHeading(orientation) turns it into degrees. */
  onNorthAlignedOrientationUpdate: LensEvent<LensQuat>;
}

/** One World Query hit (WorldQueryModule HitTestSession.hitTest callback). */
export interface LensHit {
  position: LensVec3;
  normal: LensVec3;
}

/** WorldQueryModule HitTestSession, started (Snap: a session never started returns nothing). */
export interface LensHitTestSession {
  hitTest(rayStart: LensVec3, rayEnd: LensVec3, cb: (hit: LensHit | null) => void): void;
}

/** AnchorModule Anchor: a saved place; its id is what is stored. */
export interface LensAnchor {
  id: string;
}

/** AnchorModule.AnchorTrackingState, as strings (map the enum in OriTour.ts). */
export type LensAnchorState = "initializing" | "ready" | "tracking" | "lost" | "error";

/** An AnchorComponent on its own SceneObject, tracking one anchor. */
export interface LensTrackedAnchor {
  /** The anchor object's transform (the AnchorComponent drives it). */
  transform: LensTransform;
  state(): LensAnchorState;
  /** Destroy the SceneObject (stops tracking). */
  destroy(): void;
}

/**
 * AnchorModule AnchorSession (Lens Studio 5.25+), opened with
 * `anchorModule.openSession(options)`. createWorldAnchor takes a world mat4;
 * the port passes position (cm) and rotation and OriTour.ts builds the mat4.
 */
export interface LensAnchorSession {
  createWorldAnchor(position: LensVec3, rotation: LensQuat): Promise<LensAnchor>;
  /** Resolves once the space is mapped enough (tell the wearer to look around). */
  saveAnchor(anchor: LensAnchor): Promise<void>;
  /** Rejects if the id is unknown. */
  resolveAnchor(id: string): Promise<LensAnchor>;
  deleteAnchor(anchor: LensAnchor): Promise<void> | void;
  /** Attach an AnchorComponent to a new SceneObject: OriTour.ts does the scene work. */
  track(anchor: LensAnchor): LensTrackedAnchor;
}

/**
 * A Custom Location in the scene: a SceneObject with a LocatedAtComponent
 * whose LocationAsset carries a published Location ID. `found` turns true on
 * the component's onFound (the device has recognised the scanned place) and
 * false on onLost; its transform is where the scan's origin is in the world.
 */
export interface LensLocatedAt {
  locationId: string;
  found(): boolean;
  transform: LensTransform;
}

/** `global.persistentStorageSystem.store` (GeneralDataStore). */
export interface LensDataStore {
  getString(key: string): string;
  putString(key: string, value: string): void;
  has?(key: string): boolean;
  remove?(key: string): void;
}

/** An AudioComponent on Specs. playbackMode LowPower is right for narration (Snap's audio guidance). */
export interface LensAudioComponent {
  /** Lens `AudioTrackAsset`; opaque to the port. */
  audioTrack: unknown;
  play(loops: number): void;
  stop(fade: boolean): void;
  isPlaying(): boolean;
  /** Seconds since play started; Lens `AudioComponent.position`. */
  position: number;
}

/** A Text component: `text` is what it shows; the SceneObject's enabled flag hides it. */
export interface LensText {
  text: string;
  setEnabled(on: boolean): void;
}
