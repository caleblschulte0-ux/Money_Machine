# The glasses port (December 2026)

What is built for AR glasses, how to try it, and exactly what is left that
needs a pair of glasses or a developer account. Written 2026-12-15. Nobody
at ORI has held a pair yet; everything below runs in tests and in a browser,
not on glasses.

## Which glasses, and why

**1. Snap Specs (first target).** The consumer Specs started shipping in the
US on 3 December 2026 ($2,195, 51° field of view, about four hours of
battery; new orders fill from early 2027)
([Road to VR](https://www.roadtovr.com/specs-ar-glasses-shipping-date-us-uk-france-2027/)).
They are still the only see-through glasses that pin a 3D figure to a spot
outdoors, which is Caleb's top requirement (a mammoth that stays put while
you walk around it). Two ways onto them, both built:

- **The Specs browser.** It runs WebXR: the AR module, hit test, hand input
  and anchors that last for the session; not plane detection, depth,
  lighting estimation or camera access, and Snap warns that a page using
  too much memory is stopped
  ([Snap's WebXR page](https://docs.lensstudio.com/develop/capabilities/ar/webxr/?target=specs),
  [specs-devs/webxr](https://github.com/specs-devs/webxr)). Our web app is
  already WebXR, so this route is `glasses-ar.html`: a link, no account, no
  install.
- **A Lens (Lens Studio).** Native, and the only route to **Custom
  Locations**: scan the spot at Falls Park once, and the mammoth stands on
  exactly that spot every visit, for every visitor. Also persistent anchors,
  GPS and a north-aligned heading. This is `ports/lens/`, exported by
  `npm run export:lens`.

**2. Android XR glasses (second target), first XREAL Aura.** Launched 28
October 2026 (wired to a puck, 70° field of view, $1,099 launch price,
$1,279 list; US, Canada, Japan, Korea). Chrome on Android XR runs WebXR with
the AR module, hit test, anchors, depth and light estimation
([Android developers: WebXR](https://developer.android.com/develop/xr/develop-with-webxr)),
so `glasses-ar.html` is already its port. Google's Geospatial anchoring for
wired XR glasses is now stable in ARCore for Jetpack XR
([Android developers blog](https://android-developers.googleblog.com/)),
which is the native route later if a web anchor is not steady enough.

**Not a target for figures: Meta Ray-Ban Display.** Its developer preview
(Web Apps and the Device Access Toolkit) is still a heads-up display with no
world tracking for developers, so it cannot pin a figure. The tour itself
(stops, narration, captions, the guide line) runs there as the web app with
`?display=glasses`, as PORTING.md says.

## What is built

| Piece | Where | What it does |
|---|---|---|
| Shared glasses loop | `src/core/glassesloop.ts` | One frame of the tour on any glasses: figures, scene card, the HUD line (guide, prompt or caption). Platform-free, so the Lens and the web page share it. |
| Specs browser / Android XR page | `glasses-ar.html`, `src/web/glassesar.ts`, `src/web/hud3d.ts` | The whole tour in a WebXR session on a see-through display: a small panel that follows your view (12° below eye level) instead of a phone screen, figures and scene cards world-locked, a pinch is the tap. Fur off and antialiasing off for the Specs memory budget (`?fur=on` to measure it). Modes: walk the tour here (stops moved around you), start at Falls Park, or just place a mammoth. |
| Specs adapters | `ports/lens/*.ts` | Every core port for Lens Studio: location, heading, clock and per-frame scheduler, storage, bundled assets, audio with captions, the HUD panel, and a `WorldTracker` on Lens hit test, Snap's anchor module (saved anchors survive a restart) and **Custom Locations** (a figure on the scanned spot, falling back to GPS placement if the scan is not found in 20 s). Units converted (Lens is centimetres). |
| Specs Lens component | `ports/lens/component/OriTour.ts` | The one script attached in Lens Studio: finds the Lens objects, hands them to the runtime, draws figures and cards each frame, pinch selects. |
| Lens export | `tools/export_lens.mjs` (`npm run export:lens`) | A drop-in folder for a Lens Studio project: core and adapters with Lens-style imports, the tour content, figures as plain glb, `ori-lens.json` listing what to fill in, and setup steps. |
| Custom Location config | `config/specs-sites.json` | Where each stop's scan ID and offset go. Empty: Falls Park is not scanned. |
| Simulator | `test/fakespecs.ts`, `test/specs-lens.test.ts` | A fake pair of Specs (its world turned and shifted from ours, GPS 7 m off, compass 14° off, Lens units, saved anchors, scans) and 11 tests that walk the real Falls Park tour through the Lens port: every stop plays, figures land near their spot and on the ground and stay put, the Dakota stop shows no figure, a Custom Location puts the figure on the exact spot despite the GPS and compass error, a saved anchor brings it back after a restart. |
| Export test | `test/export-lens.test.ts` | Exports into a temp folder and type-checks the result with stand-in Lens globals, so the export cannot rot. |

**Added 2026-12-16 (the new figures):** the re-rigged mammoth walks into
its spot on glasses as on the phone, then blends into its idle: on the page
through the shared `stepArrival` (`src/web/figures3d.ts`), on Specs through
`ports/lens/motion.ts` (`FigureMotion`: the drawn pose closes on the anchor,
which never moves, and clip weights for the Lens Animation Player). The
settler plays its new idle. The lighter, glasses-safe coat is on by default
on the page as a light coat (`?fur=lite`, 4 shells instead of 16; `?fur=on`
for all of it, `?fur=off` for none). The Specs runtime obeys the same-day
switch (`live.json`: from `liveUrl`, else the last good copy, else the one
bundled in the Lens) and the held Dakota narration; the export leaves held
narration out of the Lens entirely and now writes each figure's real front
turn (it wrote 0 for every figure before).

**Added 2026-12-20 (hardening, no hardware needed):**
- The page says what went wrong instead of freezing: a failed start is
  reported in plain words with a "reload" line, a double press cannot start
  two sessions, a session that ends says which features the browser granted
  and can be started again, and `?figure=` with a name that does not exist
  falls back to the mammoth and says so.
- A frame budget (`src/core/framebudget.ts`): under 40 fps for 3 s and the
  page drops the fur and says "Drawing lighter to keep the figure steady",
  once. `?readout=1` shows the frame rate on the panel.
- The 20-second hold check (`src/core/holdcheck.ts`, from the phone) runs on
  glasses too: the panel says whether the figure held its spot and by how
  many cm it moved. Everything is on `window.__oriGlasses` for tests.
- **The glasses page is now tested in a real browser with a fake headset**
  (`test/fakexr.js`, `test/glasses-page.test.ts`): headless Chromium, a
  fake WebXR see-through device with hit test and anchors. The test starts
  a session, pinches, checks the mammoth is placed on an anchor and drawn,
  waits out the hold check ("held"), ends the session and reads the
  "Press a button to start again" line. Skips if no Chromium is found.
- The Lens export writes `SETUP_WITH_CLAD.md`: the whole Lens Studio setup
  as one brief, with a check after each step, for a Claude Code session
  driving Lens Studio through Snap's CLAD plugin, ending in the 30-second
  Preview recording. It is what the PC session runs once Lens Studio is
  installed.

`npm run check` runs all of it (157 tests, 17 on the simulated Specs, 2 on
the page in a fake headset).
The first day with a real pair: `docs/SPECS_FIRST_DAY.md`.

## How to try it

- **In a browser now:** open
  `https://raw.githack.com/caleblschulte0-ux/Money_Machine/claude/project-thread-okeu6z/ori_tour/glasses-ar.html`
  on an Android phone in Chrome (ARCore) to see the glasses layout on a
  phone. "Just place a mammoth" puts one where you pinch (tap). On a
  desktop it says the browser has no WebXR AR; that is expected.
- **On Specs:** open the same link in the Specs browser.
- **On XREAL Aura:** open the same link in Chrome on the glasses.
- **The Lens:** `cd ori_tour && npm ci && npm run export:lens`, then follow
  `build/lens/ORI/README.md` in Lens Studio 5.25 or later.
- **The simulator:** `node --test test/specs-lens.test.ts`.

## First hour on a pair (in order; the printable version is docs/SPECS_FIRST_DAY.md)

1. **Specs browser: does a page get GPS and a compass?** Open
   `glasses-ar.html` and press "Walk the tour here". If it says it cannot
   get a position, the browser route is figures-only ("Just place a
   mammoth") and the tour needs the Lens. Snap's WebXR page does not say
   either way.
2. Frame rate and memory with the mammoth (the page shows the figure
   status; Snap stops a page on memory). If it stops, try the calf
   (`?figure=mammoth-calf`) and report it.
3. How the figure reads on a see-through display: black does not draw on
   these lenses; the coat may need lightening (ART REALISM ruling).
4. **Lens Studio:** open the export, let Lens Studio's type checker read
   `OriTour.ts` and fix what it reports (written from Snap's docs and
   samples, never compiled by Lens Studio).
5. Heading sign: if the guide arrow points the wrong way, tick
   `flipHeading` on the component.
6. Axes and units: the figure should stand upright, life size, facing you.
   If it is 100 times too small or large, check `CM_PER_M` in
   `ports/lens/convert.ts`.
7. Hit test rate: if placing a figure is slow, lower `rayDownDeg` or the
   stale time in `ports/lens/tracker.ts`.
8. Scan the falls stop with Snap's Custom Locations Lens, put the Location
   ID in `config/specs-sites.json`, and check the mammoth lands on the
   same spot on three visits.

## Exactly what needs a device or an account

| Needed | For | Cost | Who |
|---|---|---|---|
| A pair of Snap Specs | Every step above on Specs | $2,195, or a loaner through a Snap partnership (the Glasses thread's lead) | Caleb pays or Snap lends; not bought |
| Lens Studio 5.25+ on a computer | Building the Lens | Free | Install on Caleb's laptop (heads-up first) |
| A Snap developer account, the Specs app paired with the glasses | Sending a Lens to Specs; Lens location needs the paired app and internet | Free | In Caleb's name; not made |
| A Custom Locations scan of each figure stop | The figure on the exact spot every visit | Free | Someone at the park with Specs |
| XREAL Aura (or any Android XR glasses) | The second target | $1,099-$1,279 | Not bought |
| Android Studio's Android XR emulator | Checking the page on Android XR without glasses (Chrome in the emulator) | Free | Any computer |

Nothing in this list has been bought, signed up for or requested.

## What is not known until we hold a pair

- Whether the Specs browser exposes geolocation and device orientation.
- Whether Lens Studio accepts our glb files as exported (meshopt removed)
  and the narration as .m4a (`--mp3` converts if not).
- Frame rate, heat and battery with a life-size skinned mammoth.
- How tightly a Custom Location holds outdoors at Falls Park (light,
  season, crowds) and how far from the scan point a visitor can stand.
- On Android XR, how steady a WebXR anchor is outdoors without Geospatial.
