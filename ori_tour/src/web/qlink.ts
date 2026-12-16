// AR Quick Look links with no three.js: what a page needs to open a prepared
// USDZ in Apple's AR view (iPhone and iPad). The tour page (app.ts) uses it
// for "Put the mammoth on this table"; quicklook.ts re-exports it for ar.ts.

/** True on browsers that open AR Quick Look links (Safari and other browsers on iPhone and iPad). */
export function quickLookAvailable(): boolean {
  const a = document.createElement("a");
  return a.relList.supports("ar");
}

/**
 * Fetch a USDZ ahead of the tap and hand back a blob URL. Quick Look has to
 * open inside the tap itself, and a blob needs no server file type, which
 * static hosts often get wrong for .usdz. Null if the file cannot be fetched.
 */
export async function prefetchUsdz(path: string): Promise<string | null> {
  try {
    const r = await fetch(path);
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: "model/vnd.usdz+zip" }));
  } catch (e) {
    console.warn("USDZ prefetch failed", e);
    return null;
  }
}

/** Open Quick Look at true scale. Must run inside a tap. */
export function openQuickLook(url: string): void {
  const a = document.createElement("a");
  a.rel = "ar";
  // Quick Look only follows an AR link that wraps an image
  a.appendChild(document.createElement("img"));
  a.href = `${url}#allowsContentScaling=0`;
  a.click();
}
