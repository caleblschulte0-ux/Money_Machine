// The wearer's text panel for WebXR on glasses (Snap Specs' browser, Chrome on
// Android XR): words drawn on a canvas, shown on a small plane that floats in
// front of the wearer. A phone puts these words in the browser's DOM overlay;
// head-worn browsers have none (Specs: not in its WebXR feature list), so on
// glasses they live in the 3D scene.
//
// It follows the head lazily (a "tag-along"): it stays put while the head
// turns a little, and drifts back in front when the wearer looks well away,
// so reading it never means chasing it. It sits below eye line so the
// landmark and the figure stay clear (Snap's design guidance for Specs).
// Additive display: black is see-through, so the panel is a dark plate with
// light text, not a light card.

import * as THREE from "three";

import type { HudText } from "../core/glassesloop.ts";

const W = 1024;
const H = 400;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > width && line) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1]}…`;
    return kept;
  }
  return lines;
}

const ARROWS = ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"];
const arrowChar = (deg: number | null): string =>
  deg == null ? "" : (ARROWS[Math.round((((deg % 360) + 360) % 360) / 45) % 8] ?? "");

export interface HudOptions {
  /** Metres in front of the eyes. Default 1.2. */
  distanceM?: number;
  /** Below eye line, degrees. Default 12. */
  belowDeg?: number;
  /** Panel width, metres. Default 0.5. */
  widthM?: number;
  /** The wearer must look this far away before the panel follows, degrees. Default 25. */
  followAfterDeg?: number;
}

export class HudPanel {
  private readonly canvas = document.createElement("canvas");
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  readonly mesh: THREE.Mesh;
  private readonly o: Required<HudOptions>;
  private drawn = "";
  private yaw: number | null = null;

  constructor(scene: THREE.Scene, opts: HudOptions = {}) {
    this.o = { distanceM: 1.2, belowDeg: 12, widthM: 0.5, followAfterDeg: 25, ...opts };
    this.canvas.width = W;
    this.canvas.height = H;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("no 2D canvas");
    this.ctx = ctx;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    const h = (this.o.widthM * H) / W;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(this.o.widthM, h),
      new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, toneMapped: false, depthTest: false }),
    );
    this.mesh.name = "hud";
    this.mesh.renderOrder = 20;
    scene.add(this.mesh);
  }

  /** Words and placement for this frame. head: the viewer pose in the scene's space. */
  update(hud: HudText, head: THREE.Object3D | null): void {
    this.paint(hud);
    this.mesh.visible = hud.visible && head != null;
    if (!head) return;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(head.quaternion);
    const headYaw = Math.atan2(-fwd.x, -fwd.z);
    if (this.yaw == null) this.yaw = headYaw;
    let d = headYaw - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const after = (this.o.followAfterDeg * Math.PI) / 180;
    if (Math.abs(d) > after) this.yaw += d - Math.sign(d) * after * 0.6; // catch up, not snap
    const below = (this.o.belowDeg * Math.PI) / 180;
    const r = this.o.distanceM;
    const p = head.position;
    this.mesh.position.set(
      p.x - Math.sin(this.yaw) * Math.cos(below) * r,
      p.y - Math.sin(below) * r,
      p.z - Math.cos(this.yaw) * Math.cos(below) * r,
    );
    this.mesh.lookAt(p);
  }

  private paint(hud: HudText): void {
    const key = JSON.stringify(hud);
    if (key === this.drawn) return;
    this.drawn = key;
    const c = this.ctx;
    c.clearRect(0, 0, W, H);
    if (!hud.visible) return void (this.tex.needsUpdate = true);
    c.fillStyle = "rgba(12,13,16,0.82)";
    c.beginPath();
    c.roundRect(0, 0, W, H, 36);
    c.fill();
    let y = 40;
    const pad = 44;
    if (hud.title) {
      c.fillStyle = "#ffbe5a";
      c.font = `600 54px ${FONT}`;
      c.textBaseline = "top";
      const arrow = arrowChar(hud.arrow);
      for (const l of wrap(c, arrow ? `${arrow}  ${hud.title}` : hud.title, W - 2 * pad, 2)) {
        c.fillText(l, pad, y);
        y += 64;
      }
    }
    if (hud.detail) {
      c.fillStyle = "#d8d5ce";
      c.font = `400 40px ${FONT}`;
      for (const l of wrap(c, hud.detail, W - 2 * pad, 2)) {
        c.fillText(l, pad, y);
        y += 50;
      }
    }
    if (hud.caption) {
      y = Math.max(y + 10, hud.title || hud.detail ? y + 10 : 50);
      c.fillStyle = "#ffffff";
      c.font = `500 44px ${FONT}`;
      for (const l of wrap(c, hud.caption, W - 2 * pad, Math.max(1, Math.floor((H - y - 20) / 54)))) {
        c.fillText(l, pad, y);
        y += 54;
      }
    }
    this.tex.needsUpdate = true;
  }
}
