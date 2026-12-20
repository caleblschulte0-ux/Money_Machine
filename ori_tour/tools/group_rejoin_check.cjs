// Listen together, the bad days: a leader page reload (same code comes back,
// the follower rejoins on its own), a code that does not exist, and no server.
// Needs a local PeerJS server on 127.0.0.1:9000 and npm run serve (see
// tools/group_check.cjs). 2026-12-20: all four pass, no page errors.
const { chromium, devices } = require(process.env.PW || "playwright");
(async () => {
  const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const errs = [];
  const A = await (await b.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 1 })).newPage();
  const B = await (await b.newContext({ ...devices["Pixel 7"], deviceScaleFactor: 1 })).newPage();
  for (const [n, p] of [
    ["A", A],
    ["B", B],
  ])
    p.on("pageerror", (e) => errs.push(n + " " + e.message));
  const peer = "peer=127.0.0.1:9000";
  const lead = async () => {
    await A.waitForSelector("#btnMeeting:not([disabled])");
    await A.click("#btnMeeting");
    await A.click("#mtGroup");
    await A.waitForFunction(() => /^[A-Z0-9]{5}$/.test(document.getElementById("groupCode").textContent), null, {
      timeout: 30000,
    });
    return A.textContent("#groupCode");
  };
  await A.goto(`http://localhost:8000/index.html?demo=meeting&offline=off&${peer}`);
  const code1 = await lead();
  await B.goto(`http://localhost:8000/listen.html?g=${code1.toLowerCase()}&${peer}&offline=off`);
  await B.click("#btnJoin");
  await B.waitForSelector("#follow:not([hidden])");
  await B.waitForTimeout(3000);
  console.log("1 follower:", await B.textContent("#lStatus"), "| leader:", await A.textContent("#groupCount"));
  // the leader's page reloads (a phone that locked, a tab refresh)
  await A.reload();
  await B.waitForTimeout(2500);
  console.log("2 after leader reload, follower:", await B.textContent("#lStatus"));
  const code2 = await lead();
  console.log("3 leader code again:", code1, "->", code2);
  for (let i = 0; i < 25; i++) {
    await B.waitForTimeout(1000);
    if (/With the group|Back with/.test(await B.textContent("#lStatus"))) break;
  }
  console.log("4 follower:", await B.textContent("#lStatus"), "| leader:", await A.textContent("#groupCount"));
  // join a code that does not exist
  const C = await (await b.newContext({ ...devices["Pixel 7"] })).newPage();
  await C.goto(`http://localhost:8000/listen.html?g=zzzzz&${peer}`);
  await C.click("#btnJoin");
  await C.waitForFunction(
    () =>
      document.getElementById("joinNote").textContent.length > 8 &&
      !/Joining/.test(document.getElementById("joinNote").textContent),
    null,
    { timeout: 30000 },
  );
  console.log("5 wrong code:", await C.textContent("#joinNote"));
  // no server at all
  const D = await (await b.newContext({ ...devices["Pixel 7"] })).newPage();
  await D.goto(`http://localhost:8000/listen.html?g=abcde&peer=127.0.0.1:9999`);
  await D.click("#btnJoin");
  await D.waitForFunction(
    () =>
      !/Joining/.test(document.getElementById("joinNote").textContent) &&
      document.getElementById("joinNote").textContent.length > 8,
    null,
    { timeout: 40000 },
  );
  console.log("6 no server:", await D.textContent("#joinNote"));
  console.log("errors", errs);
  await b.close();
})();
