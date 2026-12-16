# First day with a pair of Specs (one page)

For the day ORI first holds Snap Specs, bought or on loan. The goal is to
come home knowing whether the tour works on them, with notes, not to make it
perfect. About four hours of battery: do the indoor part plugged in.

## Before the day (at a computer, no glasses needed)

- [ ] Lens Studio 5.25 or later installed on the laptop (free; a heads-up to
      Caleb before any install).
- [ ] Snap developer login and the Specs app on the phone (in Caleb's name;
      he makes them).
- [ ] `cd ori_tour && npm ci && npm run export:lens` and open the folder in
      a new Specs project, following `build/lens/ORI/README.md`. Fix what
      Lens Studio's type checker reports in `OriTour.ts` (it was written from
      Snap's docs, never compiled by Lens Studio). Note each fix.
- [ ] Each figure prefab: true size, front to -z, an Animation Player with
      Idle (and Walk for the mammoth) under those exact names, autoplay off.
- [ ] Bring: the laptop and charger, a USB-C power bank, the phone, this
      page, a tape measure, a pen.

## Hour 1: indoors, plugged in

1. [ ] Pair the Specs app, allow location, connect to Wi-Fi.
2. [ ] **Browser route.** In the Specs browser open
       `https://raw.githack.com/caleblschulte0-ux/Money_Machine/claude/project-thread-okeu6z/ori_tour/glasses-ar.html`
       (there is a "One more step" page first). Press "Just place a
       mammoth", pinch on the floor. Write down: did it appear, did it walk
       in and stop, does the coat read or look like a hole, frame rate
       (smooth / steps / stops), did Snap stop the page for memory.
3. [ ] If it stopped or stutters: reload with `?fur=off`, then with
       `&figure=mammoth-calf`. Note which one runs.
4. [ ] Press "Walk the tour here". Does it ask for location and get a
       position? **This decides the route**: if the browser gives no
       position or compass, the tour needs the Lens; figures-only still
       works in the browser.
5. [ ] **Lens route.** Send the Lens from Lens Studio. Check, in order:
       panel visible and readable; the guide arrow points the right way
       (turn right: if the arrow swings the wrong way tick `flipHeading`);
       the mammoth stands upright, life size (3 m at the shoulder; if it is
       100 times too big or small check `CM_PER_M`), feet on the floor,
       walks in, then idles.

## Hour 2: outdoors (a parking lot first, not the park)

6. [ ] Lens: walk the test layout. Each stop plays its narration with
       captions on the panel; the Dakota stop shows its reason and plays
       nothing.
7. [ ] Walk all the way around the mammoth twice, then 30 m away and back.
       Measure with the tape how far it moved from where it first stood.
       Under 30 cm is good; write the number down either way.
8. [ ] Lock and wake the glasses; quit and reopen the Lens. Does the
       mammoth come back on the same spot (saved anchor)?
9. [ ] Note sun, cloud and time: see-through displays wash out in sun.
10. [ ] Battery left after the outdoor hour.

## If there is time: Falls Park

11. [ ] Scan the falls stop with Snap's Custom Locations Lens. Put the
        Location ID in `config/specs-sites.json` with where the mammoth
        stands relative to the scan, re-export, and check it lands on the
        same spot on three visits.

## Bring back

Photos or a screen recording from the glasses, the numbers above, and the
list of fixes made in Lens Studio. That is the whole report.
