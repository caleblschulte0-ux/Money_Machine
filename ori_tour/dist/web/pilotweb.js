// The web port's side of pilot counts (src/core/pilot.ts): where events go
// (config/pilot.json's report_url, or nowhere), the sign code from the URL
// (?s=), and a random visit id from the browser's crypto. Both pages use it.
import { PilotLog, signCode } from "../core/pilot.js";
import { browserStorage, fetchSoon } from "./platform.js";
/** Anonymous pilot events go to config/pilot.json's report_url when one is set; otherwise nowhere. */
async function sender() {
    try {
        const r = await fetchSoon("config/pilot.json", 3000);
        const cfg = (r.ok ? await r.json() : {});
        const url = cfg.report_url?.trim();
        if (!url)
            return null;
        // text/plain keeps it a "simple" request: a cross-origin beacon with a
        // JSON type is refused (Chrome throws), and no preflight is needed.
        return (e) => {
            const body = JSON.stringify(e);
            let queued = false;
            try {
                queued = navigator.sendBeacon?.(url, new Blob([body], { type: "text/plain;charset=UTF-8" })) ?? false;
            }
            catch {
                queued = false;
            }
            if (!queued)
                void fetch(url, { method: "POST", body, keepalive: true, mode: "no-cors" }).catch(() => { });
        };
    }
    catch {
        return null;
    }
}
const visitId = () => typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
export async function makePilot(tourId) {
    return new PilotLog(browserStorage(), tourId, await sender(), {
        sign: signCode(new URLSearchParams(location.search).get("s")),
        newVisit: visitId,
    });
}
