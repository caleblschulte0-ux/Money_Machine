// The whole tour on paper: every stop's words, its scene and its sources, for
// a visitor without a smartphone, a staff binder, or a review meeting. Built
// from the same package the app plays, so the page can never disagree with
// what visitors hear. A held stop prints why it is held, never its draft words.

import { loadTour } from "../core/tour.ts";
import type { Stop } from "../core/types.ts";
import { fetchAssets } from "./platform.ts";

const params = new URLSearchParams(location.search);
const TOUR_ID = (params.get("tour") ?? "falls-park").replace(/[^\w-]/g, "");
const esc = (x: unknown): string =>
  String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

function stopHtml(s: Stop): string {
  const n = s.narration;
  const words = n.held
    ? `<p class="held">${esc(n.held)}</p>`
    : `<p class="words">${esc(n.text)}</p><p class="review">Status: ${esc(n.review)}</p>`;
  const tl = (s.scene.timeline ?? []).map((t) => `<li><b>${esc(t.year)}</b> ${esc(t.text)}</li>`).join("");
  const lines = n.held ? "" : (s.scene.lines ?? []).map((l) => `<li>${esc(l)}</li>`).join("");
  const sources = s.sources.map((x) => `<li>${esc(x.label)}<br><span class="url">${esc(x.url)}</span></li>`).join("");
  return `<section class="stop">
    <div class="kicker">Stop ${s.order}</div>
    <h2>${esc(s.name)}</h2>
    <p class="face">Stand on the path and face ${esc(s.facing.target_name)}.</p>
    ${words}
    ${tl || lines ? `<h3>On screen</h3><ul class="scene">${tl}${lines}</ul>` : ""}
    ${sources ? `<h3>Sources</h3><ul class="sources">${sources}</ul>` : ""}
  </section>`;
}

async function main(): Promise<void> {
  const { tour, map } = await loadTour(`content/${TOUR_ID}/`, fetchAssets);
  const metres = Math.round(map.legs.reduce((n, l) => n + l.metres, 0) / 10) * 10;
  document.title = `${tour.title} tour: the full script`;
  const el = document.getElementById("script");
  if (!el) return;
  el.innerHTML = `
    <header>
      <div class="brand">OPEN RANGE <span>INTERACTIVE</span></div>
      ${tour.sample ? `<p class="sample">${esc(tour.sample)}</p>` : ""}
      <h1>${esc(tour.title)} · the full script</h1>
      <p class="sub">${esc(tour.subtitle)} · ${tour.stops.length} stops · about ${metres} m of walking path</p>
      <p class="safety">${esc(tour.safety.intro ?? "Stay on the paths and watch your footing.")}</p>
      <button class="print" onclick="print()">Print</button>
    </header>
    ${tour.stops.map(stopHtml).join("")}
    <footer>
      <p>${esc(tour.status)}</p>
      <p>${tour.credits.map(esc).join(" · ")}</p>
    </footer>`;
}

main().catch((e: unknown) => {
  const el = document.getElementById("script");
  if (el) el.textContent = `Could not load the script: ${e instanceof Error ? e.message : String(e)}`;
});
