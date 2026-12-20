# ori_tour: notes for Claude sessions

Open Range Interactive (ORI) builds phone-free augmented-reality walking tours
for AR glasses. ORI writes the software; destinations (parks, museums,
historic sites) rent it. First site: Falls Park, Sioux Falls, SD, three stops
(the falls; the river and the Dakota; the Queen Bee Mill), aiming at a free,
supervised public pilot in spring 2027. Caleb Schulte is the founder; Claude
runs the build. This folder is the tour player and its content package.

## Rules that do not bend

- **Never fabricate.** Only history a source on the stop supports. Where
  research is thin the stop says so in `todo` and the narration says it is
  still being researched. No invented people, scenes, quotes, visitors or
  installations, in words or in art.
  - The falls geology narration (2026-12-15) is written ONLY from the park's
    own markers, 'Legacy of Ice and Rock' (1997, hmdb 112817: glacier a mile
    thick, ~14,000 years ago, meltwater cut the new course) and 'The Sioux
    Quartzite' (1965, hmdb 124602: over a billion years old, river on this
    course ~10,000 years). Still unreviewed by a geologist. The promo's
    "twelve thousand years ago" line stays unsourced and unused.
  - The mill narration is from the marker 'Hive of the Queen City' (hmdb
    124190) and Explore the Falls.
  - The Dakota stop is a **draft pending advice from Dakota tribal historic
    preservation offices** (Flandreau Santee Sioux, Sisseton-Wahpeton). Its
    words, any image, and how the generated voice pronounces Oceti Sakowin
    all wait on that review. Scene art there only with Dakota guidance.
    Its narration carries `narration.held`: a held narration is NEVER played
    on any device (TourSession shows the scene with the reason as its caption
    for `HELD_SHOW_MS`, then completes the stop), and script.html prints the
    reason, not the draft. Remove `held` only on the THPOs' word.
  - Mill content waits on a Siouxland Heritage Museums check.
- **The app never claims what is not built.** The promo video describes
  recognising what you look at, water-edge cutoff and group audio sync.
  Recognition and water-edge cutoff do not exist. Coordination BETWEEN groups
  (no two groups talking over each other) is planned in the core and shown on
  `groups.html` with simulated walkers only. Listening together WITHIN one
  group now works between real phones (below, 2026-12-20), tested between two
  browser pages over a local relay, not yet on two real phones at the park. Offline play now does (below).
- **Pictures only when the visitor stands still**, with one exception:
  between stops, walking is audio only. At a stop, a world-locked figure may
  stay visible while the visitor walks around it (Caleb's requirement,
  2026-10-06; the exception is that narrow on purpose). This is a safety rule;
  do not widen it to make a demo smoother.
- No model identifiers in commits, PR text or code.

## Caleb's top requirement (2026-10-06): figures that sit in one spot

*"Things need to be able to sit in one spot, like a mammoth, or a settler."*
A 3D figure is put on the ground and STAYS there, in the world, while the
visitor walks all the way around it, walks away and comes back. This replaces
the earlier default of heading-gated 2.5D cards with no world-locked figures
outdoors, and it decides which glasses are viable (the comparison is in the
project files, `ori/build/glasses-world-locked-figures.md`: Snap Spectacles
can; Meta Ray-Ban Display cannot).

- **Built (PR #14):** `WorldTracker` port (optional persistence),
  `FigureStage` (`src/core/anchoring.ts`, free placement), `TourFigures`
  (`src/core/tourfigures.ts`, figures inside the tour), pose math
  (`space.ts`), the figure catalogue (`figures.ts`), and `ar.html`
  (`src/web/ar.ts`): "Walk the tour here", "Start at the park", "Just place a
  figure". Android Chrome with ARCore runs it in the page (`src/web/xr.ts`,
  WebXR hit-test + anchors). iPhone has no WebXR AR: the tour runs in the page
  and "See the mammoth here" opens the figure's USDZ in Apple's AR Quick Look
  (`src/web/quicklook.ts`), which anchors it but runs outside our page.
- **Figures in the tour:** `stop.figure` in tour.json (model, scale,
  `offset_m` and `bearing_deg` from the stop, `yaw_deg`, `anchoring`
  auto|tap, `note`), validated by `validateTour` and the schema. Falls:
  woolly mammoth 9 m toward the falls. Mill: settler. Dakota: no figure
  until the Dakota THPOs advise. Positions are provisional, to be set on
  site. On arrival `TourFigures` learns north in tracking space from
  compass/tracking-yaw pairs and puts the figure on the ground near its spot
  with no tap; GPS (±5 m) and compass (a few degrees) error means NEAR, not
  on. If GPS, compass or ground is not good enough within 12 s it asks for a
  tap. Between stops the figure is taken down (audio only).
- **Real models, open licences only** (`assets/figures/`, credits in
  `CREDITS.md`, `figures.ts` `credit`): "woolly mammoth" (the falls stop's
  figure) is SDPM Esare's CC BY 4.0 model at adult size, 3 m, said so in its
  credit; "mammoth skeleton" is the Smithsonian scan (CC0, 3.44 m); "mammoth
  calf" is the SDPM model as published; "settler" is Quaternius's stylised
  cowboy (CC0, no period claim). The 2026-10-07 search found no verifiable
  free realistic adult mammoth or settler (CREDITS.md "Not used"); paid
  options went to Caleb as a cost ask, nothing bought. glb is meshopt-compressed; USDZ is made from it by
  `node tools/build_figures.mjs --usdz` (also `--views <dir>` to check which
  way each model faces, `--measure` for load time on a throttled
  connection). Budgets in `figures.ts`, held by `test/figures.test.ts`.
- **Gaussian splats (2026-10-12):** Caleb, of real people on Quest: "it looks
  real as shit". Those are filmed/scanned Gaussian splats. A figure may carry
  `file.splat` (`FigureSplat`: `.splat` file, `madeFrom` "capture"|"model",
  `frontYawDeg`); the web port draws it with Spark 2.3.1 (MIT, World Labs,
  vendored as `vendor/spark.js` by `tools/vendor_three.mjs`) through
  `src/web/splat3d.ts`, falling back to the glb when WebGL2 is missing or the
  load fails. Snap Lens Studio also takes splats (`.ply`), so the same capture
  ports to Spectacles. Today's only splat, "mammoth (splat test)", is MADE
  FROM the mesh by `node tools/build_figures.mjs --splats`
  (`tools/splat_from_glb.py`, bpy): it proves the pipe, it is not realism,
  and its name and credit must say so (held by `test/figures.test.ts`). A
  real capture (a costumed person scanned on a phone, or studio volumetric
  for motion) is trained elsewhere and copied in with `madeFrom: "capture"`.
  iPhone Quick Look cannot show a splat; it keeps the USDZ.
- **Fur (2026-10-14):** the painted-hair texture read as a grey elephant
  (Caleb, 10-11: "How is this gonna look ultra-realistic?"). `file.fur`
  (`FigureFur`: depth, shells, strands, root/tip colour, bare pieces) is
  catalogue data; the web port draws it as shell fur (`src/web/fur3d.ts`):
  `shells` copies of the skinned mesh pushed out along the normal, keeping
  strand pixels only, sharing geometry, skeleton and texture, so it moves
  with the idle clip and adds no download. Tusks and eyes stay bare per mesh
  piece by average texture brightness (`bareAbove`/`bareBelow`, measured on
  the model). Cost: one draw of the whole mesh per shell (woolly mammoth: 16
  x 57k triangles); `?fur=off` turns it off. `look.ts` occlusion chains onto
  the fur shader rather than replacing it. iPhone Quick Look gets the coat
  too: `tools/usdz_blender.py --fur` adds 6 decimated, skinned shells cut
  by one strand map through UsdPreviewSurface `opacityThreshold` (Blender
  writes the map but not the threshold, so it is set with pxr and repackaged),
  and the skin under it in the root colour; +6 MB (USDZ 10.7 MB). Checked by
  re-importing in Blender (Cycles needs `transparent_max_bounces` raised or
  the shells render black); not yet seen in Quick Look itself.
  A glasses port grows the same coat with its own fur (Lens Studio shells).
- **Walking in and glasses-safe fur (2026-12-16):** a figure with
  `file.walk` (the woolly mammoth and calf: ORI's in-place "Walk" clip from
  `tools/rig_mammoth.py`) walks into its spot each time it is put down in AR:
  `arrivalWalk` (core) starts the model one figure-height behind the anchored
  spot and moves it forward at `heightsPerS` (0.15: measured, not guessed, by
  `tools/walkcheck.html` driven headless, which reports how fast each planted
  foot travels back relative to the body), then it blends into the idle.
  Only the model moves; the anchor never does. `?walkin=off` turns it off.
  Quick Look (iPhone) plays only the idle. Fur colours were lifted (root
  0x5a4330, tips 0xa88e72) because see-through glasses cannot draw dark;
  `test/figures.test.ts` refuses near-black fur. The USDZ was rebuilt with
  them (`node tools/build_figures.mjs --usdz --only woolly-mammoth`).
- **Weak signal and iPhone sound (2026-12-16):** iPhone Safari only lets
  audio play from a tap, so `WebAudio.unlock()` plays a silent clip on ONE
  shared `<audio>` element inside the tap and every narration reuses it; in
  `ar.ts` the unlock runs before the compass prompt. A narration that has not
  started in `START_TIMEOUT_MS` (6 s) or errors goes on as captions from the
  current line, and a watchdog ends it at duration + 10 s, so a bad file never
  stalls the tour. Network reads that gate the page use `fetchSoon` (an
  abortable timeout): `live.json` 3.5 s then the last good copy, pilot config
  3 s. The intro buttons start `disabled` under "Loading the tour…" until
  `main()` has the tour; a failure says so with "try again". The meeting
  demo warms its narration, cues and scene layers first ("Getting the tour
  ready… n of N", 12 s cap). Measured at 400 ms / 50 KB/s: buttons ready
  ~8 s, no page errors. Meeting layout was checked on iPhone SE, iPhone 13,
  Pixel 7 and Galaxy S9+ (the map hides while a scene is up; under 640 px
  tall the lens shrinks and the presenter bar scrolls sideways).
- **iPhone = AR Quick Look, so the USDZ IS the iPhone figure** (Caleb tests
  on an iPhone; first run 2026-10-07: "like a 2020 Snapchat filter, not
  terrible but it can be a lot better"). USDZ is written by Blender
  (`tools/usdz_blender.py`, `pip install bpy` on Python 3.11): binary USD, full
  mesh (static scans decimated to 60k triangles), full textures as JPEG, the
  rig and the idle clip, which Quick Look loops. three's USDZExporter (text,
  static, which forced 20k triangles and 512 px) is now only the stand-in
  fallback in `quicklook.ts`. Blender's glTF importer adds an icosphere for
  bone display; the script deletes it (it once put the mammoth 1.26 m in the
  air). Check a USDZ by re-importing it in Blender and rendering it from +z.
  Quick Look link: `#allowsContentScaling=0` (no pinch scaling); one-finger
  drag still moves the figure, and Quick Look cannot turn that off.
- **What iPhone cannot do in the page (checked 2026-10-07):** Safari on
  iPhone still exposes no WebXR AR, so test mode, our light/shadow/occlusion
  and the in-page readout are Android Chrome only. Routes to test mode on an
  iPhone: Variant Launch (an App Clip that injects WebXR: hit-test, anchors,
  dom-overlay, "local" space; no light estimation or depth; free developer
  tier 3,000 views/month, Basic $99/project/month; needs an account and a
  project key), or a native ARKit app (a Mac with Xcode; a free Apple ID
  installs on his own phone for 7 days at a time, $99/year Apple Developer
  for TestFlight/keeping it installed).
- **Variant Launch is WIRED but OFF** (`src/web/launch.ts`, key in
  `config/launch.json`, empty): with a key, an iPhone gets a "Full test mode (iPhone App Clip)"
  button that opens this page in Launch's viewer, where `xr.ts` runs as on
  Android ("local" space; no light estimation or depth, said in the route
  text). The key is publishable (public script tag, domain-bound in their
  dashboard); try one with `?vlkey=`. Caleb, 2026-10-07: "no hard coding and
  easy to port": the SDK address and key are config, only the web port knows
  Launch exists, and a figure's fallback shape is catalogue data
  (`FigureInfo.standIn`), so no port names a figure id. A native iPhone or
  glasses build is one more port behind `WorldTracker`, never a core fork. The account could not be made from a
  cloud session: launch.variant3d.com and launchar.app are refused by the
  session proxy (403), 2026-10-07.
  The drawn stand-ins (`src/web/figures3d.ts`) show if a model fails to load.
- **Test mode (Caleb, 2026-10-07: "go into test mode, open my phone ...
  spawn in this mammoth"):** `ar.html` "Test mode: spawn a figure". Pick a
  figure, "Spawn here" (or tap the screen) puts it where the phone aims;
  again moves it; Remove takes it down. "Set test point here" saves where
  he stands and where the figure stands (`src/core/testpoints.ts`,
  `ori.testpoints/1` in Storage); walking back brings it back on its own
  through `TourFigures` (sites = test points). "How to judge it" is on the
  page. Tests: `test/testpoints.test.ts`.
- **Looks right in the sun (`src/web/look.ts`):** WebXR light estimation
  (sun direction and colour, ambient, reflection map), a shadow-casting sun
  aimed at the nearest figure onto a shadow catcher, neutral tone mapping,
  a room environment until an estimate arrives, and depth-sensing occlusion
  where the phone gives CPU depth. Switches: `?shadows=off`,
  `?occlusion=off`, `?estimate=off`. Occlusion's screen-to-depth mapping is
  written to the WebXR spec and NOT yet seen on a phone; if figures vanish
  wrongly, `?occlusion=off` and fix `OCCLUDE_MAIN`.
- **The real sun on every device (`src/core/sun.ts`):** where no camera
  estimate exists (iPhone through Variant Launch, later glasses) the shadow
  sun points where the real sun is, from the clock, the GPS fix and the
  learned north (NOAA solar position, tested against solstice/equinox
  geometry in `test/sun.test.ts`). Needs north learned (steady compass);
  until then the default high sun. An estimate, where there is one, wins.
- **Ground:** `isLevel` refuses hits steeper than 20 degrees (walls, car
  doors); `TourFigures.groundY()` is the median of recent level hits and
  waits until they agree within 15 cm, so one hit on a car bonnet does not
  lift a figure. WebXR hit tests ask for planes first.
- **Drift while circling** (Caleb's first phone test, 2026-10-07: "somewhat
  the same spot"): a figure within 3 m of the aimed hit gets an anchor made
  from the hit itself (`XRHitTestResult.createAnchor`, attached to the
  detected plane, which ARCore keeps fixed to the real surface as its map
  improves); farther, a free anchor. The readout says which ("to the ground
  plane" / "in space"). The hit must be from the SAME frame, so `xr.ts`
  `tick` runs the hit test before the pending anchor requests. And nothing
  is placed until tracking has been normal for `settleMs` (1.5 s): anchors
  made in the first moments drift most. Readout shows "(settling)".
- **The stop's scene stands in the world (`src/core/scenecard.ts`, drawn by
  `src/web/card3d.ts`), 2026-10-09:** the visit on glasses is the whole stop,
  not only its figure (Caleb, 10-09: "if the most special thing we are doing
  is a mammoth staying put we are cooked"). In the AR tour, when a stop's
  scene comes up its card (kicker, title, timeline/quote/lines, credit, the
  draft flag) is placed 4 m out, 25 degrees left of the landmark line (aimed
  by learned north, else where the visitor looked), and keeps that spot while
  they stay at the stop, turning to face them. It is visible only while the
  engine shows the scene (still and facing), per the stand-still rule; it
  hides when they walk and returns in the same spot. Leaving the stop takes it
  down. The core decides the words and the pose; a port draws a flat panel.
- **What a web page cannot do (say so, do not paper over it):** Chrome on
  Android has no persistent anchors, so a screen lock ends the AR session
  and the anchor is gone; "Back to AR" starts a new session and the figure is
  re-placed from the stop's position, not the exact spot. Where a browser
  has persistent anchors (Quest Browser), the handle is stored and the figure
  comes back exactly. "The mammoth stands on THE spot at the park every
  visit" needs a device that re-finds a scanned place (Snap Custom
  Locations, ARCore Geospatial/cloud anchors), not reachable from a phone web
  page.

## The meeting demo and the pilot pieces (2026-12-15)

The app is what Caleb hands a Parks or tourism official, so it must work
first try away from the park.

- **Meeting-room demo** (`src/web/meeting.ts`): "Watch the tour from here" on
  index.html (alone on screen with `?demo=meeting`; ar.html's top button links
  there). The real engine on SimulatedSensors walks the mapped route at 12x
  (audio only while moving), turns to each landmark, stands still, plays the
  real narration. A banner says the walk is simulated. Presenter bar: Skip
  ahead (skips the walk, or the story if one is playing), Sound, Sources,
  Start over, and "Put the <figure> on this table" at a figure stop (iPhone:
  the USDZ is prefetched as a blob at demo start so Quick Look opens inside
  the tap, `src/web/qlink.ts`; elsewhere `ar.html?figure=<id>`). End card:
  summary, figure, watch again, full script.
- **Scene art**: a scene with `layers` draws the picture in the top of the
  window and its words (timeline or lines) over the lower part;
  `scene.art_note` says what the art is ("Illustration by ORI, not a
  photograph"). Falls and mill art are hand-written SVG in
  `content/falls-park/scenes/` (the water animates inside the SVG). The
  Dakota stop has none, by rule.
- **Pilot counts** (`src/core/pilot.ts`, web side `src/web/pilotweb.ts`):
  per-device tallies (opened by platform; started/reached/finished per mode,
  only `park` is pilot data; ratings; recommend; figure results
  anchored/quicklook/fell-back; park starts per sign code `?s=1..99`). Events
  carry a random VISIT id made per tour start, held in memory only, never
  stored. Optional visitor feedback (text, where from, "OK to quote me") is a
  separate capped list. `config/pilot.json` `report_url` empty = nothing
  leaves the phone; set it to a collector ORI controls before the pilot.
  `index.html?stats=1` shows this phone's numbers and a CSV download.
- **Same-day off switch** (`src/core/live.ts`, `content/<tour>/live.json`):
  close the whole tour (park start disabled, message shown) or single stops
  (the engine passes them over: `EngineOptions.closed`). sw.js always asks the
  network for live.json first; it is not in offline.json's version. A broken
  file is ignored; with no signal the last good switch is used.
- **First-try updates**: when sw.js finishes caching a new version it posts
  `ori-updated`; a page still on its first screen reloads (`src/web/offline.ts`,
  both pages).
- **script.html**: the whole tour on paper from tour.json (print button).
- First screen: a safety line (paved paths, footing, look up, water's edge)
  and a privacy line.
- **The collector is built, not deployed** (2026-12-16): `collector/` is a
  Cloudflare Worker + D1 (free plan) around `src/core/collect.ts`, which keeps
  only known fields of known types plus `day` (Sioux Falls date) and drops
  everything else (IP, user agent, time). `GET /export?token=` gives JSON
  lines that the plan's `make_results.py` reads (checked end to end).
  `test/collect.test.ts` runs the real handler against a fake D1. Deploying
  needs a free Cloudflare account in ORI's name and the six commands in
  `collector/README.md`; then set `report_url` to `<worker>/e`. Beacons go as
  `text/plain` (a cross-origin JSON beacon is refused by Chrome). If an event
  name or field changes, change `collect.ts` and tell the plan thread
  (`make_results.py` reads them).
- **Did the figure stay put** (2026-12-16, `src/core/holdcheck.ts`): from
  the first frame a figure is drawn in WebXR, `HoldCheck` watches it 20 s and
  gives one verdict per placement: `held` (platform correction <= 0.3 m, no
  tracking/anchor gap > 1 s), `moved` or `lost`. Counted on the phone
  (`counts.held`, CSV "figure first 20 s") and sent as a `held` event
  (`held`, `figure`), which the collector keeps. Quick Look tells the page
  nothing, so iPhone placements are not judged. `test/holdcheck.test.ts`.

## Listening together (2026-12-20)

- One phone leads (any mode: park, here, meeting demo): "Listen together"
  starts a group and shows a 5-letter code, the listen link and its QR.
  Other phones open `listen.html?g=<code>` (or type the code), tap Join, and
  hear the leader's story at the same moment and see its scene while the
  LEADER is still and facing. A follower runs no engine of its own.
- Core `src/core/groupsync.ts`: `GroupLeader` answers clock pings and says
  where it is (`LeaderState`: stop, showing, caption, audio file, position,
  leader clock) every 400 ms and on any change; `GroupFollower` keeps the
  leader's clock (`estimateOffset`, least-delayed of 12 pings) and closes the
  gap with `catchUp` (rate within 3%, pitch kept; jump past 250 ms). Ports:
  `GroupLink` (bytes) and `SyncPlayer` (play a file at a position).
  `test/groupsync.test.ts` simulates clocks seconds apart, 40-400 ms radio,
  lost packets, slow loads: within 30-40 ms.
- Web port `src/web/grouplink.ts`: WebRTC data channels via PeerJS
  (vendor/peerjs.js, MIT), signalling server in `config/group.json` (empty =
  PeerJS's free public server, no account, no uptime promise; a self-hosted
  PeerJS server is the production answer). `?peer=host:port` uses a local one.
  The leader's audio position comes from `WebAudio.nowPlaying()`; followers
  play with `SyncAudio` (one element unlocked in the Join tap). The QR is
  vendor/qr.js (qrcode-generator, MIT).
- `tools/group_check.cjs`: two Chromium pages over a local PeerJS server,
  prints the gap each second (2026-12-20: -80..-107 ms at the first second,
  then within about 30 ms). The cloud session cannot reach 0.peerjs.com, so the public
  server path is unverified until two phones try it.
- Made sturdy for the first real try (2026-12-20, later): `config/group.json`
  `peers` is a LIST of servers tried in order (`[{}]` = public PeerJS; put a
  self-hosted one first when it exists). Both phones say in plain words what
  is wrong: no server reachable ("Can't reach the group server from this
  network. Try Wi-Fi or mobile data, or each phone can play the tour on its
  own."), wrong code ("No group with that code is open."), lost leader
  ("Lost the leading phone. Reconnecting…", then "Back with the group").
  The leader keeps its code across a reload (sessionStorage `ori.group.code`)
  and reconnects to the server with backoff; followers rejoin on their own
  (backoff to 10 s, watchdog after 6 s of silence) over a link that stays the
  same object. `tools/group_rejoin_check.cjs` (local PeerJS) checks join,
  leader reload -> same code -> follower back, wrong code, no server; all
  passed 2026-12-20.

## A new destination is content only (2026-12-16, docs/NEW_SITE.md)

- Every site is one folder `content/<folder>/` opened with `?tour=<folder>`
  (index, meeting demo, ar.html, script.html, groups.html). Nothing in the
  pages names Falls Park any more: the end card, page title, AR-page link,
  group demo and printed script read the package; the backdrop photo is the
  package's `backdrop` (Falls: `content/falls-park/backdrop.jpg`, moved from
  `assets/sim-backdrop.jpg`); the first-screen safety line is
  `safety.intro`; `sample` marks a worked example on every screen.
- `python3 tools/new_site.py new <folder> ...` starts one from
  `templates/new-site/`; `... map <folder>` draws straight legs (no OSM
  needed); then `make_narration.py --tour <folder>` and `npm run build`.
- `test/sites.test.ts` holds EVERY folder under content/ to the same rules
  (schema + validator, audio matches words, files exist and are offline,
  figures real, route in order) and checks a fresh template is valid.
- `content/good-earth-sample/` (Good Earth State Park at Blood Run, the top
  prospect): written only from GFP's own park page; no figures (no bison
  model, and no people unless the tribes co-author them); stop 3 is `held`
  for the Omaha, Ponca, Ioway and Otoe nations; the safety line says the
  mounds are graves. A pitch prop, never a tour.
- `content/mitchell-sample/` (Corn Palace, Mitchell SD) and
  `content/mill-city-sample/` (Mill City Museum / Washburn A Mill ruins,
  Minneapolis): the next two prospects in ori/plan/2027/prospect-briefs.md,
  written only from their Wikipedia articles, approximate spots, every
  narration opens "This is a sample stop." Mitchell has no figures; Mill City
  uses the settler as a generic mill worker (not a named person). Oscar Howe
  is described plainly; how his work is spoken of is a todo for those who care
  for his legacy. Pitch props, never tours.
- `content/mammoth-site-sample/` is the worked example (The Mammoth Site,
  Hot Springs): three stops written only from Wikipedia, approximate spots,
  generated narration, library figures, marked SAMPLE and "not affiliated"
  in its status, its `sample` flag and every narration. Never show it as a
  real tour or pitch it as the site's content.

## Defaults in force (Caleb can overrule any of them)

- **Scenes are 2.5D** where a stop has no figure: layered photos and
  illustrations with motion.
- **Narration voice is generated** (Kokoro-82M, Apache-2.0, run locally),
  marked on every stop as a placeholder until a human narrator records.
- **Code lives here**, Money_Machine `ori_tour/`. Branch
  `claude/ori-tour-app-f8hh67-w6ho3n` (PR #13) stacks on PR #12's branch
  `claude/ori-tour-app-f8hh67`; merging #13 folds it into #12. The figures
  work is `claude/ori-anchored-figures-5k24tv` (PR #14), stacked on #13.

## Caleb's standing requirements (2026-10-05)

- **Enterprise-level foundation**: typed code, tests that run headless,
  lint, format and CI on every push, a versioned and validated content
  schema, and docs a stranger can run and extend from.
- **Easy to port, universal**: the glasses are undecided. Portability is the
  top design constraint. The core stays platform-free; a new device is a set of
  adapters (docs/PORTING.md). Never put device code in `src/core`.
- **First test is his phone in a parking lot**, not the park: test-anywhere
  mode (`?here=1`) must keep working.

## Architecture: a portable core behind ports

```
src/core/     TypeScript, platform-free. Compiled with NO DOM and NO Node types
              (tsconfig.core.json); lint refuses window/navigator/fetch/timers/Date.now.
  ports.ts      THE porting contract: LocationSource, HeadingSource, MotionSource,
                Clock, Scheduler, AudioPort, Display, AssetLoader, Storage, WorldTracker
  space.ts      vectors, quaternions, poses in a device's tracking space
  anchoring.ts  FigureStage: place a figure, keep it in one spot, prompts (world-locked figures)
  figures.ts    the figures (mammoth, mammoth calf, settler), true sizes, model files, credits
  scenecard.ts  SceneCards: each stop's scene as a world-locked card (words + pose)
  tourfigures.ts  TourFigures: each site's figure (tour stop or test point) placed, kept, taken down, restored
  testpoints.ts   test points saved on the device (ori.testpoints/1)
  types.ts      the content package types (ori.tour/1)
  tour.ts       version check, validation, asset paths, on-site placements
  geo.ts        distance, bearing, turn, offset
  heading.ts    compass smoothing: spike rejection, circular time-based filter, steadiness
  stillness.ts  walking vs still from accelerometer + GPS, dwell hysteresis, stale-fix rule
  engine.ts     THE loop: geofence -> facing -> still -> narrate -> next stop
  view.ts       ViewModel: what any display shows and says, decided once
  session.ts    TourSession: engine + ports. All a port gets for free.
  relocate.ts   test anywhere: move the tour around the tester, scaled to a parking lot
  replay.ts     replay a recorded walk (ori.trace/1 or GPX) on a virtual clock
  synthwalk.ts  a SYNTHETIC walk from route geometry, for tests (labelled as such)
  text.ts       caption sentence rule (shared with tools/make_narration.py)
  pilot.ts      anonymous pilot counts, ratings, feedback, CSV
  live.ts       the same-day off switch (live.json)
  groupaudio.ts passing groups never talk over each other (patent Part A): predicts
                where each group is and when it speaks, finds encounters within
                interferenceM, plans the cheapest holds at flex points (a silent
                visual prompt) or skips of optional sentences, ducks as fallback;
                plus the shared-clock playhead, clock offset and rate catch-up
                that keep one group's glasses in sync
src/web/      browser adapters: platform (clock, fetch, storage), sensors (GPS,
              compass, accelerometer, simulator, replay, recorder), audio, scene,
              map, hud (sensor readout), shells/phone.ts, shells/glasses.ts, app.ts;
              figures: xr.ts (WebXRTracker), quicklook.ts (iPhone), figures3d.ts, look.ts
              (light, shadow, occlusion), ar.ts, fur3d.ts; groups.ts (demo)
vendor/       three.js bundled by tools/vendor_three.mjs (the build runs it), MIT
ar.html       the figure page: the tour with figures in AR, and free placement
groups.html   group audio demo: two simulated groups on the real route (from ar.html)
assets/figures/  figure models (glb + usdz), credited in CREDITS.md
dist/         compiled JS, COMMITTED (static hosting has no build step); CI fails if stale
schemas/      JSON Schemas: ori.tour-1 (content), ori.trace-1 (recorded walks)
docs/PORTING.md   what a Lens Studio, Android or Ray-Ban port implements, and its acceptance test
sw.js + offline.json   offline cache of the app and the whole package
content/<tour>/        tour.json, map.json, live.json, audio/, scenes/, traces/ (one folder per site)
templates/new-site/    what tools/new_site.py copies for a new site
tools/        build_map.py, make_narration.py, build_offline.py, vendor_three.mjs,
              build_figures.mjs (USDZ export, orientation views, throttled load time)
test/         node:test on the TypeScript source (Node strips types), headless
```

Displays never decide anything: they draw the ViewModel. The engine's events:
`narrate` (the session plays it through the AudioPort and reports the end),
`stop-done`, `tour-done`. Walking on to the next stop mid-narration counts the
earlier stop as done, so the tour can always complete.

## Run and test

```bash
cd ori_tour
npm ci                            # dev tools; three.js is bundled into vendor/ by the build
npm run build                     # tsc -> dist/, vendor/three.js, then offline.json
npm run check                     # typecheck (core with no DOM), lint, format, tests
npm run serve                     # http://localhost:8000
```

CI: `.github/workflows/ori-tour.yml` runs the same checks plus "dist and
offline.json match the source" on every push touching `ori_tour/`.

URL switches: `?here=1` (test anywhere: stops moved around you, readout and
camera on), `?hud=1` (sensor readout), `?sim=1` (tap the map to stand, slider
to turn), `?autostart=sim&demo=1&speedup=8` (walks itself),
`?replay=synthetic` or `?replay=<file in content/<tour>/traces/>`,
`?record=1` ("Save the walk" downloads an ori.trace/1 file),
`?display=glasses` (600x600), `?demo=meeting` (one-button meeting demo),
`?stats=1` (pilot counts on this phone), `?s=<n>` (sign code), `?edit=1` (place stops on site, export
tour.json), `?facing=off` (no compass: arrival + stillness shows the scene),
`?offline=off`.

GPS, compass and camera need HTTPS or localhost. iOS asks for motion
permission on the Start tap.

Figures: `ar.html` (Android: Chrome with ARCore; iPhone: Safari, Quick
Look). Hosted at
`https://raw.githack.com/caleblschulte0-ux/Money_Machine/claude/ori-anchored-figures-5k24tv/ori_tour/ar.html`.

Hosted: `https://raw.githack.com/caleblschulte0-ux/Money_Machine/claude/ori-tour-app-f8hh67-w6ho3n/ori_tour/index.html`
(an interstitial page first; checked from outside with Apify web-fetch, because
the cloud agent proxy blocks githack, jsDelivr and github.io). GitHub Pages from
that branch gives a clean URL once Caleb enables it in repo settings.

## After changing things

- Any source change: `npm run build` and commit `dist/`, `vendor/` and `offline.json`.
- Changed narration text: `KOKORO_DIR=<models> python3 tools/make_narration.py`
  (model files and setup in the script's docstring; Hugging Face is blocked
  from cloud sessions, the GitHub release works). The tests fail if text and
  audio disagree (`text_sha`).
- Changed the package shape: update `src/core/types.ts`, `validateTour` and
  `schemas/ori.tour-1.schema.json` together; `test/schema.test.ts` holds them
  in agreement. A breaking change is `ori.tour/2`, never a silent edit to /1.
- Moved a stop: `python3 tools/build_map.py` re-routes the legs.
- A real recorded walk goes in `content/<tour>/traces/` and is replayed by the
  tests from then on. The synthetic walk is generated, not recorded; say so
  wherever it is used.

## The plan (Caleb agreed 2026-10-05)

1. Core/shell split, compass smoothing, stillness, walk replay, generated
   audio, offline cache: **done** (phase two). TypeScript core behind ports,
   CI, schema, test-anywhere mode, porting guide: **done**.
2. Make the phone version real: a hosted URL, one recorded walk at the park
   (Caleb, `?record=1`), placement fixes from `?edit=1`.
3. Content pipeline: folder in, validated bundle out, so site two is a
   weekend. 2.5D scene layers (`scene.layers`: drawn with heading parallax by
   `src/web/scene.ts`; no stop has real layer art yet).
4. Device shells as hardware appears: Snap Spectacles (Lens Studio, has GPS,
   heading and world anchors), Meta Ray-Ban Display (600x600 heading-gated
   cards; whether its Web Apps expose a compass heading is the first thing to
   test, `?facing=off` is the fallback), Android wrapper for XREAL/RayNeo.
   Lens Studio and Android builds need Caleb's computer.
5. Operator tools last: kiosk reset, battery/location dashboard, play counts.

Company context (outreach, funding, City, hardware research) lives in the
project files under `ori/`, not in this repo.
