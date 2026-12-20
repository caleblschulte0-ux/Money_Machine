// Two real browser pages listening together over a LOCAL PeerJS server: the
// leader runs the meeting demo and shares, the follower joins by its link, and
// every second the gap between their narration positions is printed (ms).
//   node -e "require('peer').PeerServer({port:9000,path:'/',host:'127.0.0.1'})" &
//   npm run serve &
//   node tools/group_check.cjs        (2026-12-20: gaps -81 then within ±31 ms)
const { chromium, devices } = require(process.env.PW || "playwright");
(async () => {
  const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const errs = [];
  const A = await (await b.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 1 })).newPage();
  const B = await (await b.newContext({ ...devices["Pixel 7"], deviceScaleFactor: 1 })).newPage();
  for (const [n, p] of [
    ["A", A],
    ["B", B],
  ]) {
    p.on("pageerror", (e) => errs.push(n + " " + e.message));
    p.on("console", (m) => m.type() === "error" && errs.push(n + " console " + m.text()));
  }
  const peer = "peer=127.0.0.1:9000";
  await A.goto(`http://localhost:8000/index.html?demo=meeting&offline=off&${peer}`);
  await A.waitForSelector("#btnMeeting:not([disabled])");
  await A.click("#btnMeeting");
  await A.click("#mtGroup");
  await A.waitForFunction(() => /^[A-Z0-9]{5}$/.test(document.getElementById("groupCode").textContent), null, {
    timeout: 20000,
  });
  const code = await A.textContent("#groupCode");
  const link = await A.getAttribute("#groupLink", "href");
  console.log("code", code, link);
  await A.waitForTimeout(800);
  await A.screenshot({ path: "group-leader.png" });
  await B.goto(link + "&offline=off");
  await B.click("#btnJoin");
  await B.waitForSelector("#follow:not([hidden])", { timeout: 20000 });
  console.log("joined; leader says", await A.textContent("#groupCount"));
  const gaps = [];
  for (let i = 0; i < Number(process.env.SECONDS || 45); i++) {
    await A.waitForTimeout(1000);
    const [a, bb] = await Promise.all([
      A.evaluate(() => ({ t: performance.timeOrigin + performance.now(), p: window.oriTour.audio.nowPlaying() })),
      B.evaluate(() => {
        const pl = window.oriListen.player;
        return {
          t: performance.timeOrigin + performance.now(),
          p: pl.position(),
          f: pl.el.src,
          v: window.oriListen.follower.view(),
        };
      }),
    ]);
    if (a.p && bb.p != null && bb.f.endsWith(a.p.audio)) {
      const gap = (bb.p - (a.p.posS + (bb.t - a.t) / 1000)) * 1000;
      gaps.push(Math.round(gap));
    }
    if (i === 20) {
      await B.screenshot({ path: "group-follower.png" });
      console.log(
        "B status",
        await B.textContent("#lStatus"),
        "| stop",
        await B.textContent("#lStop"),
        "| rtt",
        bb.v.rttMs,
      );
    }
  }
  console.log("gaps ms", gaps.join(" "));
  console.log(
    "errors",
    errs.filter((e) => !/launchar/.test(e)),
  );
  await b.close();
})();
