// The glasses page (glasses-ar.html) end to end in a real browser, inside a
// FAKE WebXR headset (test/fakexr.js: a see-through display, a floor, hit
// tests and anchors). It proves the page's own logic and drawing run in an AR
// session: it starts, puts the mammoth where the wearer looks on a pinch,
// draws it, says so on the panel, judges its first 20 s, and stops cleanly.
// It does not prove any real headset behaves like the fake.
//
// Needs a Chromium: CHROMIUM=<path>, Playwright's /opt/pw-browsers/chromium,
// or Google Chrome (as on GitHub's runners). Without one the test says so and
// skips; it never passes without having run.

import assert from "node:assert/strict";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, normalize } from "node:path";
import { test } from "node:test";

import { HOLD_WINDOW_MS } from "../src/core/holdcheck.ts";
import { ROOT } from "./helpers.ts";

const BROWSERS = [
  process.env.CHROMIUM,
  "/opt/pw-browsers/chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter((p): p is string => !!p);
const exe = BROWSERS.find((p) => existsSync(p) && statSync(p).isFile());

const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".glb": "model/gltf-binary",
  ".m4a": "audio/mp4",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

function serve(): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      const a = server.address();
      resolve({ server, url: `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}` });
    }),
  );
}

interface PageState {
  status: string;
  running: boolean;
  frames: number;
  fps: number;
  placed: string[];
  hud: { title: string; detail: string; caption: string };
  verdicts: { figure: string; result: string; correctionM: number }[];
  features: string[];
  figure: string;
}

test(
  "the glasses page runs in a (fake) WebXR headset: pinch places the mammoth, it holds, the session ends cleanly",
  { skip: exe ? false : "no Chromium on this machine (set CHROMIUM=<path>)", timeout: 120_000 },
  async () => {
    const { chromium } = await import("playwright-core");
    const { server, url } = await serve();
    const browser = await chromium.launch({
      executablePath: exe,
      args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      page.on("response", (r) => {
        if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`);
      });
      await page.addInitScript({ content: readFileSync(join(ROOT, "test", "fakexr.js"), "utf8") });
      await page.goto(`${url}/glasses-ar.html`);
      const st = (): Promise<PageState> =>
        page.evaluate(() => (window as unknown as { __oriGlasses: PageState }).__oriGlasses);
      const until = async (what: string, ok: (s: PageState) => boolean, ms = 30_000): Promise<PageState> => {
        const end = Date.now() + ms;
        for (;;) {
          const s = await st();
          if (ok(s)) return s;
          if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(s)}`);
          await page.waitForTimeout(200);
        }
      };

      // the glasses page defaults to the light coat
      assert.match(page.url(), /fur=lite/);
      await until("the ready line", (s) => s.status.startsWith("Ready"));

      await page.click("#try");
      let s = await until("frames in the session", (x) => x.running && x.frames > 20);
      assert.ok(s.features.includes("anchors"), `features: ${s.features.join(", ")}`);
      assert.equal(s.figure, "woolly-mammoth");
      assert.match(s.hud.detail, /Pinch to place the woolly mammoth/i);
      const before = await page.screenshot();

      // look down at the floor about 3.4 m ahead and pinch
      await page.evaluate(() =>
        (window as unknown as { __fakeXR: { stand: (...a: number[]) => void } }).__fakeXR.stand(0, 0, 0, -25),
      );
      await page.waitForTimeout(2000); // tracking settles before anything is placed
      await page.evaluate(() => (window as unknown as { __fakeXR: { pinch: () => void } }).__fakeXR.pinch());
      s = await until("the mammoth placed", (x) => x.placed.includes("woolly-mammoth"));
      assert.match(s.hud.title, /Walk around it/);
      const anchors = await page.evaluate(() =>
        (window as unknown as { __fakeXR: { anchorCount: () => number } }).__fakeXR.anchorCount(),
      );
      assert.ok(anchors >= 1, "no anchor was made for the figure");

      // it is drawn: the frame changes where it stands (the model loads, walks in, idles)
      await page.waitForTimeout(4000);
      const after = await page.screenshot();
      assert.notDeepEqual(after, before, "nothing new was drawn after placing the mammoth");

      // walk around it: the first-20-seconds verdict comes up and says it held
      await page.evaluate(() =>
        (window as unknown as { __fakeXR: { stand: (...a: number[]) => void } }).__fakeXR.stand(1.5, -1, 30, -30),
      );
      s = await until("the 20-second verdict", (x) => x.verdicts.length > 0, HOLD_WINDOW_MS + 20_000);
      assert.equal(s.verdicts[0]!.result, "held", JSON.stringify(s.verdicts));

      // the session ends from the system menu: the page stops and offers a restart
      await page.evaluate(() => (window as unknown as { __fakeXR: { end: () => void } }).__fakeXR.end());
      s = await until("the stop line", (x) => !x.running);
      assert.match(s.status, /Stopped\. Granted: .*anchors.*Press a button to start again/);

      assert.deepEqual(errors, [], `page errors: ${errors.join(" | ")}`);
    } finally {
      await browser.close();
      server.close();
    }
  },
);

test(
  "the glasses page says plainly when the asked-for figure does not exist",
  { skip: exe ? false : "no Chromium on this machine (set CHROMIUM=<path>)", timeout: 60_000 },
  async () => {
    const { chromium } = await import("playwright-core");
    const { server, url } = await serve();
    const browser = await chromium.launch({
      executablePath: exe,
      args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
      await page.addInitScript({ content: readFileSync(join(ROOT, "test", "fakexr.js"), "utf8") });
      await page.goto(`${url}/glasses-ar.html?figure=unicorn`);
      await page.waitForFunction(() =>
        (window as unknown as { __oriGlasses: PageState }).__oriGlasses.status.startsWith("Ready"),
      );
      await page.click("#try");
      await page.waitForFunction(() => (window as unknown as { __oriGlasses: PageState }).__oriGlasses.frames > 5);
      const s = await page.evaluate(() => (window as unknown as { __oriGlasses: PageState }).__oriGlasses);
      assert.equal(s.figure, "woolly-mammoth");
      assert.match(s.hud.detail, /No figure called "unicorn"/);
    } finally {
      await browser.close();
      server.close();
    }
  },
);
