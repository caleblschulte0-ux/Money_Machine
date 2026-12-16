// The web port's side of pilot counts (src/core/pilot.ts): where events go
// (config/pilot.json's report_url, or nowhere), the sign code from the URL
// (?s=), and a random visit id from the browser's crypto. Both pages use it.

import { PilotLog, signCode, type PilotEvent } from "../core/pilot.ts";
import { browserStorage, fetchSoon } from "./platform.ts";

/** Anonymous pilot events go to config/pilot.json's report_url when one is set; otherwise nowhere. */
async function sender(): Promise<((e: PilotEvent) => void) | null> {
  try {
    const r = await fetchSoon("config/pilot.json", 3000);
    const cfg = (r.ok ? await r.json() : {}) as { report_url?: string };
    const url = cfg.report_url?.trim();
    if (!url) return null;
    return (e) => {
      const body = JSON.stringify(e);
      if (!navigator.sendBeacon?.(url, new Blob([body], { type: "application/json" })))
        void fetch(url, { method: "POST", body, keepalive: true, mode: "no-cors" }).catch(() => {});
    };
  } catch {
    return null;
  }
}

const visitId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);

export async function makePilot(tourId: string): Promise<PilotLog> {
  return new PilotLog(browserStorage(), tourId, await sender(), {
    sign: signCode(new URLSearchParams(location.search).get("s")),
    newVisit: visitId,
  });
}
