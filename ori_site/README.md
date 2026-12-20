# ori_site: the Open Range Interactive public website

One static page (`index.html` + `site.css` + `assets/`), no build step, no external requests.
Live link (GitHub Pages is not used): https://raw.githack.com/caleblschulte0-ux/Money_Machine/claude/ori-anchored-figures-5k24tv/ori_site/index.html

- Demo links are relative (`../ori_tour/...`), so the site must stay on the same branch as `ori_tour/`.
- `assets/` frames, the hero loop and `ori-film.mp4` are cut from "ORI glasses promo v6" with ffmpeg
  (letterbox bars cropped; the film re-encoded at 1280 wide, CRF 27).
- Rules for the copy: glasses are the product; the Falls Park pilot is *proposed*; the Dakota stop is
  shown only after the tribal historic preservation offices advise; renders are labelled as
  concept visualizations; no partners, quotes or numbers without a source.
- Link preview: `assets/og.jpg` (1200x630 card) and the og:/twitter: tags use the absolute raw.githack URL.
  When the site moves to a clean address, change `og:url`, `og:image` and `twitter:image` in `index.html`.
- "Your park next" shows the Good Earth sample tour (`content/good-earth-sample`) as a sample only.
