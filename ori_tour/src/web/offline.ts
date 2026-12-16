// Offline cache and first-try updates for every page. sw.js caches the app
// and the package; when a new version has finished downloading it tells the
// open pages, and a page still on its first screen reloads straight away, so
// a freshly pushed demo shows on the first open instead of the second.

export function registerOffline(opts: { off?: boolean; idle: () => boolean; notify?: (t: string) => void }): void {
  if (!("serviceWorker" in navigator) || opts.off) return;
  navigator.serviceWorker.addEventListener("message", (e: MessageEvent) => {
    const data = e.data as { type?: string } | null;
    if (data?.type !== "ori-updated") return;
    if (opts.idle()) location.reload();
    else opts.notify?.("An update is ready: it loads the next time you open the tour.");
  });
  navigator.serviceWorker.register("sw.js").catch(() => {
    /* file:// or blocked: online only */
  });
}

/** "ios" | "android" | "other", for anonymous pilot counts only. */
export function platform(): "ios" | "android" | "other" {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/.test(ua)) return "android";
  return "other";
}
