// Lens Studio world space <-> the core's tracking space (src/core/space.ts).
//
// Both are right-handed with +y up, and a camera looks down its own -z (Snap's
// samples aim rays along `-camera.forward`; ours look down -z). The one
// difference is units: Lens Studio works in centimetres, the core in metres.
// CM_PER_M is the only constant here; if a device test shows figures 100x
// too big or small, it is this. Axis conventions are to be confirmed on the
// first device run (docs/GLASSES_PORT.md, "first hour on a pair").

import type { Pose, Quat, Vec3 } from "../../src/core/space.ts";
import type { LensQuat, LensTransform, LensVec3 } from "./lens.ts";

export const CM_PER_M = 100;

export const toMetres = (v: LensVec3): Vec3 => ({ x: v.x / CM_PER_M, y: v.y / CM_PER_M, z: v.z / CM_PER_M });
export const toLensUnits = (v: Vec3): LensVec3 => ({ x: v.x * CM_PER_M, y: v.y * CM_PER_M, z: v.z * CM_PER_M });
export const toQuat = (q: LensQuat): Quat => ({ x: q.x, y: q.y, z: q.z, w: q.w });

/** A Lens transform's world pose, in the core's units. */
export const poseOf = (t: LensTransform): Pose => ({
  position: toMetres(t.getWorldPosition()),
  orientation: toQuat(t.getWorldRotation()),
});

/**
 * The rotation that keeps `yaw` (about +y) and tilts +y onto the surface
 * normal: a hit pose by WebXR's convention (+y is the normal), which is what
 * the core's isLevel() reads. Normal is any length.
 */
export function surfaceQuat(normal: Vec3, yaw: number): Quat {
  const n = Math.hypot(normal.x, normal.y, normal.z) || 1;
  const nx = normal.x / n;
  const ny = normal.y / n;
  const nz = normal.z / n;
  // tilt: shortest rotation from +y to the normal
  const w = 1 + ny;
  let tilt: Quat;
  if (w < 1e-6)
    tilt = { x: 1, y: 0, z: 0, w: 0 }; // upside down: half turn about x
  else {
    const l = Math.hypot(nz, -nx, w) || 1; // axis = y x n = (nz, 0, -nx)... normalised with w
    tilt = { x: nz / l, y: 0, z: -nx / l, w: w / l };
  }
  const yq: Quat = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
  // tilt after yaw: q = tilt * yaw
  return {
    x: tilt.w * yq.x + tilt.x * yq.w + tilt.y * yq.z - tilt.z * yq.y,
    y: tilt.w * yq.y - tilt.x * yq.z + tilt.y * yq.w + tilt.z * yq.x,
    z: tilt.w * yq.z + tilt.x * yq.y - tilt.y * yq.x + tilt.z * yq.w,
    w: tilt.w * yq.w - tilt.x * yq.x - tilt.y * yq.y - tilt.z * yq.z,
  };
}
