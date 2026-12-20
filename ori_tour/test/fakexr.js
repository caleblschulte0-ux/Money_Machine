// A FAKE WebXR headset for headless tests of the glasses page
// (test/glasses-page.test.ts). Injected before the page loads; it stands in
// for navigator.xr the way a Specs browser or Chrome on Android XR would:
// an "immersive-ar" session with an additive display (see-through glasses),
// a viewer 1.6 m above a flat floor, hit tests against that floor, anchors
// that stay exactly where they were made, and a pinch ("select").
//
// It is only as good as what it imitates: it proves the page's own logic and
// drawing run end to end in a WebXR session, not that any real headset does.
// window.__fakeXR lets a test move the head and pinch.
(() => {
  const EYE = 1.6;
  const head = { x: 0, y: EYE, z: 0, yaw: 0, pitch: -25 };
  const rad = (d) => (d * Math.PI) / 180;

  const quatYawPitch = (yawDeg, pitchDeg) => {
    const y = rad(yawDeg) / 2;
    const p = rad(pitchDeg) / 2;
    const qy = [0, Math.sin(y), 0, Math.cos(y)];
    const qx = [Math.sin(p), 0, 0, Math.cos(p)];
    // q = qy * qx
    return {
      x: qy[3] * qx[0] + qy[0] * qx[3] + qy[1] * qx[2] - qy[2] * qx[1],
      y: qy[3] * qx[1] - qy[0] * qx[2] + qy[1] * qx[3] + qy[2] * qx[0],
      z: qy[3] * qx[2] + qy[0] * qx[1] - qy[1] * qx[0] + qy[2] * qx[3],
      w: qy[3] * qx[3] - qy[0] * qx[0] - qy[1] * qx[1] - qy[2] * qx[2],
    };
  };
  const matrixOf = (p, q) => {
    const { x, y, z, w } = q;
    return new Float32Array([
      1 - 2 * (y * y + z * z),
      2 * (x * y + z * w),
      2 * (x * z - y * w),
      0,
      2 * (x * y - z * w),
      1 - 2 * (x * x + z * z),
      2 * (y * z + x * w),
      0,
      2 * (x * z + y * w),
      2 * (y * z - x * w),
      1 - 2 * (x * x + y * y),
      0,
      p.x,
      p.y,
      p.z,
      1,
    ]);
  };
  const transform = (p, q) => ({
    position: { x: p.x, y: p.y, z: p.z, w: 1 },
    orientation: { x: q.x, y: q.y, z: q.z, w: q.w },
    matrix: matrixOf(p, q),
  });
  const forward = () => {
    const y = rad(head.yaw);
    const p = rad(head.pitch);
    return { x: -Math.sin(y) * Math.cos(p), y: Math.sin(p), z: -Math.cos(y) * Math.cos(p) };
  };

  class XRRigidTransform {
    constructor(position = {}, orientation = {}) {
      const p = { x: position.x ?? 0, y: position.y ?? 0, z: position.z ?? 0 };
      const q = { x: orientation.x ?? 0, y: orientation.y ?? 0, z: orientation.z ?? 0, w: orientation.w ?? 1 };
      Object.assign(this, transform(p, q));
    }
  }

  const anchors = new Set();
  const makeAnchor = (p, q) => {
    const a = { anchorSpace: { pose: transform(p, q) }, delete: () => anchors.delete(a) };
    anchors.add(a);
    return a;
  };

  class XRFrame {
    constructor(session) {
      this.session = session;
      this.trackedAnchors = anchors;
    }
    getViewerPose() {
      const q = quatYawPitch(head.yaw, head.pitch);
      const t = transform(head, q);
      const canvas = document.querySelector("canvas");
      const aspect = (canvas?.width || 1280) / (canvas?.height || 720);
      const f = 1 / Math.tan(rad(51) / 2); // Specs: about 51 degrees across
      const near = 0.05;
      const far = 100;
      const projectionMatrix = new Float32Array([
        f / aspect,
        0,
        0,
        0,
        0,
        f,
        0,
        0,
        0,
        0,
        (far + near) / (near - far),
        -1,
        0,
        0,
        (2 * far * near) / (near - far),
        0,
      ]);
      return { transform: t, emulatedPosition: false, views: [{ eye: "none", projectionMatrix, transform: t }] };
    }
    getHitTestResults() {
      const d = forward();
      if (d.y >= -1e-6) return [];
      const k = -head.y / d.y;
      if (k > 12) return [];
      const p = { x: head.x + d.x * k, y: 0, z: head.z + d.z * k };
      const q = { x: 0, y: 0, z: 0, w: 1 };
      return [
        { getPose: () => ({ transform: transform(p, q) }), createAnchor: () => Promise.resolve(makeAnchor(p, q)) },
      ];
    }
    createAnchor(rigid) {
      return Promise.resolve(makeAnchor(rigid.position, rigid.orientation));
    }
    getPose(space) {
      return space?.pose ? { transform: space.pose } : null;
    }
  }

  class XRWebGLLayer {
    constructor(session, gl) {
      this.framebuffer = null;
      this.framebufferWidth = gl.drawingBufferWidth;
      this.framebufferHeight = gl.drawingBufferHeight;
      this.ignoreDepthValues = true;
    }
    getViewport() {
      return { x: 0, y: 0, width: this.framebufferWidth, height: this.framebufferHeight };
    }
  }

  class XRSession extends EventTarget {
    constructor() {
      super();
      this.renderState = { baseLayer: null, depthNear: 0.05, depthFar: 100 };
      this.environmentBlendMode = "additive";
      this.inputSources = [];
      this.enabledFeatures = ["viewer", "local", "hit-test", "anchors"];
      this.ended = false;
    }
    updateRenderState(s) {
      Object.assign(this.renderState, s);
    }
    async requestReferenceSpace(type) {
      return { type };
    }
    async requestHitTestSource() {
      return { cancel() {} };
    }
    requestAnimationFrame(cb) {
      return window.requestAnimationFrame((t) => {
        if (!this.ended) cb(t, new XRFrame(this));
      });
    }
    cancelAnimationFrame(id) {
      window.cancelAnimationFrame(id);
    }
    async end() {
      this.ended = true;
      this.dispatchEvent(new Event("end"));
    }
  }

  let current = null;
  const xr = {
    isSessionSupported: async (mode) => mode === "immersive-ar",
    requestSession: async (mode) => {
      if (mode !== "immersive-ar") throw new Error("only immersive-ar is faked");
      current = new XRSession();
      return current;
    },
  };
  Object.defineProperty(navigator, "xr", { value: xr, configurable: true });
  for (const [k, v] of Object.entries({ XRRigidTransform, XRFrame, XRWebGLLayer, XRSession }))
    Object.defineProperty(window, k, { value: v, configurable: true, writable: true });
  // no layers module in the fake: three must take the plain XRWebGLLayer path
  Object.defineProperty(window, "XRWebGLBinding", { value: undefined, configurable: true, writable: true });
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext])
    // a real Chromium has makeXRCompatible but rejects it with no headset attached
    if (C) C.prototype.makeXRCompatible = async () => {};

  window.__fakeXR = {
    head,
    /** Stand at (x, z) on the floor looking toward yaw (0 = -z, + = left), pitch (negative = down). */
    stand(x, z, yaw = 0, pitch = -25) {
      Object.assign(head, { x, z, yaw, pitch });
    },
    pinch() {
      current?.dispatchEvent(new Event("select"));
    },
    end() {
      void current?.end();
    },
    anchorCount: () => anchors.size,
  };
})();
