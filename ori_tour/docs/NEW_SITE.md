# Adding a destination

A new tour is **content files only**. No code changes. Everything a site has
lives in one folder, `content/<folder>/`. The app finds it with `?tour=<folder>`:

| What | Link |
|---|---|
| Walk it at the site | `index.html?tour=<folder>` |
| Meeting demo (plays itself at a table) | `index.html?demo=meeting&tour=<folder>` |
| Try it anywhere (stops dropped around you) | `index.html?tour=<folder>&here=1` |
| AR page (figures) | `ar.html?tour=<folder>` |
| Printable script | `script.html?tour=<folder>` |
| Group audio demo | `groups.html?tour=<folder>` |

A worked example is `content/mammoth-site-sample/` (The Mammoth Site, Hot
Springs). It is marked SAMPLE on every screen and is not affiliated with the
site. Copy its shape, not its words.

## The five steps

```bash
cd ori_tour
# 1. start the folder from the template (templates/new-site/)
python3 tools/new_site.py new mitchell --title "Prehistoric Indian Village" \
    --subtitle "Mitchell, South Dakota" --start 43.7270,-98.0270 --start-name "Visitor center"
# 2. write content/mitchell/tour.json (below)
# 3. walking legs between the stops, start -> stop 1 -> stop 2 ...
python3 tools/new_site.py map mitchell
# 4. narration audio and captions (free, local voice; see the tool's header)
KOKORO_DIR=/path/to/models python3 tools/make_narration.py --tour mitchell
# 5. offline list, then every check
npm run build && npm run check
```

`npm run check` runs `test/sites.test.ts` on **every** folder under
`content/`. A new site passes only if it is valid, its audio says its words,
every file it names exists and is cached offline, every figure is a real
model, and its route runs in order. If the words change, re-run step 4.

## What goes in `tour.json`

The full rules are `schemas/ori.tour-1.schema.json` (and `src/core/types.ts`).
Per stop:

- **`position`, `radius_m`**: where the stop is and how close counts as
  arrived. Measure it on a site walk. `placement` says how sure you are.
- **`facing`**: what the visitor looks at (`target` lat/lon or
  `bearing_deg`), and the hint. The scene shows only when they face it and
  stand still (the safety rule; never turn it off).
- **`narration.text`**: what they hear, in plain spoken sentences, **only
  from the sources on that stop**. Nothing invented. `review` says who has
  checked it. A stop the site or a tribe has not cleared gets `held` (a short
  line shown instead; nothing plays).
- **`scene`**: what they see. `kind` is `list` (short lines), `timeline`
  (year + line), `quote`, `image`, or `layers` (ORI artwork in
  `scenes/`, with `art_note` saying it is an illustration).
- **`sources`**: every source the words came from. Printed on the script.
- **`figure`** (optional): a 3D figure from the library in
  `src/core/figures.ts` (`woolly-mammoth`, `mammoth`, `mammoth-calf`,
  `settler`). `note` says why it is there. A new KIND of figure is the one
  thing that is not content-only: it is a model plus a library entry.

Per tour: `safety.intro` is the safety line on the first screen and the
script, in the site's own words. `backdrop` (optional) is a photo for the
demo backdrop, in the folder. `sample` marks a worked example. `live.json`
is the same-day off switch (close the tour or one stop without an update).

## What this does not do yet

- Map layers (paths, water, buildings) come from OpenStreetMap through a
  site-specific tool (`tools/build_map.py` for Falls Park). Without them the
  map shows the straight legs only, which is enough for the tour to run.
- Pilot counts use the tour's `id`. The collector keeps only the tours listed
  in its `TOURS` setting (`collector/wrangler.toml`); add the new id there.
