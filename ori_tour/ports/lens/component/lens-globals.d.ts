// STAND-IN declarations of the Lens Studio globals OriTour.ts uses, so this
// repo can type-check the component without Lens Studio. They are written from
// Snap's documentation and official samples (2026-12-15) and are NOT copied
// into a Lens Studio project: there, the installed StudioLib.d.ts is the
// truth, and any difference it reports is a line of OriTour.ts to fix.
/* eslint-disable @typescript-eslint/no-explicit-any */

declare function component(target: any, context?: any): any;
declare function input(target: any, context?: any): any;
declare function getTime(): number;
declare function require(module: string): any;

declare class vec3 {
  constructor(x: number, y: number, z: number);
  x: number;
  y: number;
  z: number;
  static one(): vec3;
}
declare class quat {
  constructor(w: number, x: number, y: number, z: number);
  x: number;
  y: number;
  z: number;
  w: number;
}
declare class mat4 {
  static compose(translation: vec3, rotation: quat, scale: vec3): mat4;
}

interface LensEventRegistration {
  bind(cb: (...args: any[]) => void): void;
  /** DelayedCallbackEvent: fire after this many seconds. */
  reset(seconds: number): void;
  enabled: boolean;
}
interface Transform {
  getWorldPosition(): vec3;
  getWorldRotation(): quat;
  setWorldPosition(v: vec3): void;
  setWorldRotation(q: quat): void;
  setLocalScale(v: vec3): void;
}
interface SceneObject {
  name: string;
  enabled: boolean;
  getTransform(): Transform;
  createComponent(type: string): any;
  getComponent(type: string): any;
  getChildrenCount(): number;
  getChild(i: number): SceneObject;
  destroy(): void;
}
interface Text {
  text: string;
  sceneObject: SceneObject;
}
interface AudioTrackAsset {
  name: string;
}
interface TextAsset {
  text: string;
}
interface ObjectPrefab {
  instantiate(parent: SceneObject | null): SceneObject;
}
interface AudioComponent {
  audioTrack: any;
  play(loops: number): void;
  stop(fade: boolean): void;
  isPlaying(): boolean;
  position: number;
  playbackMode: any;
}
interface LensEventList<T> {
  add(cb: (v: T) => void): void;
}
interface LocatedAtComponent {
  onFound: LensEventList<void>;
  onLost: LensEventList<void>;
  getSceneObject(): SceneObject;
}
declare const Audio: { PlaybackMode: { LowPower: any; LowLatency: any } };
declare const GeoLocation: {
  createLocationService(): any;
  getNorthAlignedHeading(orientation: quat): number;
};
declare const GeoLocationAccuracy: { Navigation: any; Best: any; Default: any };
declare const HitTestSessionOptions: { create(): any };
declare const AnchorModule: {
  AnchorSessionOptions: new () => { area?: string };
  AnchorTrackingState: { Initializing: any; Ready: any; Tracking: any; Lost: any; Error: any };
};
declare const global: {
  scene: { createSceneObject(name: string): SceneObject };
  persistentStorageSystem: { store: any };
  deviceInfoSystem: { isEditor(): boolean };
};
declare class BaseScriptComponent {
  createEvent(type: string): LensEventRegistration;
  getSceneObject(): SceneObject;
}

// Animation (Snap: AnimationPlayer API page, checked 2026-12-16)
interface AnimationClip {
  name: string;
  weight: number;
}
interface AnimationPlayer {
  getClip(name: string): AnimationClip | null;
  getClipIsPlaying(name: string): boolean;
  playClipAt(name: string, time: number): void;
  stopClip(name: string): void;
}
// Internet Module fetch (Lens Studio 5)
declare class Request {
  constructor(url: string, init?: { method?: string });
}
