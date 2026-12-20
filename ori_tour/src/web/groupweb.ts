// "Listen together" on the leading phone: start a group, show its code and
// link, and keep followers told where this phone is (src/core/groupsync.ts).

import { GroupLeader } from "../core/groupsync.ts";
import type { TourSession } from "../core/session.ts";
import type { WebAudio } from "./audio.ts";
import { hostGroup, type HostedGroup } from "./grouplink.ts";
import { intervalScheduler, wallClock } from "./platform.ts";

const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el;
};

export interface Sharing {
  group: HostedGroup;
  leader: GroupLeader;
  stop: () => void;
}

/** The address a follower opens: listen.html on this same host, with the code. */
export function listenUrl(code: string): string {
  const u = new URL("listen.html", location.href);
  u.search = `?g=${code}`;
  const peer = new URLSearchParams(location.search).get("peer");
  if (peer) u.searchParams.set("peer", peer);
  return u.href;
}

interface QrApi {
  qrcode: (
    type: number,
    level: "L" | "M" | "Q" | "H",
  ) => {
    addData(s: string): void;
    make(): void;
    createSvgTag(o: { cellSize?: number; margin?: number; scalable?: boolean }): string;
  };
}

/** The listen link as a QR code, so another phone's camera joins in one look. */
async function drawQr(el: HTMLElement, url: string): Promise<void> {
  try {
    const { qrcode } = (await import(new URL("../../vendor/qr.js", import.meta.url).href)) as QrApi;
    const q = qrcode(0, "M");
    q.addData(url);
    q.make();
    el.innerHTML = q.createSvgTag({ margin: 2, scalable: true });
  } catch {
    el.hidden = true; // the code and link still work
  }
}

export async function startSharing(o: {
  tourFolder: string;
  session: () => TourSession | null;
  audio: WebAudio;
}): Promise<Sharing> {
  const panel = $("groupPanel");
  panel.hidden = false;
  $("groupCode").textContent = "…";
  $("groupLink").textContent = "Starting a group…";
  const status = (text: string, ok: boolean): void => {
    const el = $("groupState");
    el.textContent = ok ? "" : text;
    el.hidden = ok;
  };
  const group = await hostGroup(status);
  const url = listenUrl(group.code);
  $("groupCode").textContent = group.code.toUpperCase();
  const a = $("groupLink") as HTMLAnchorElement;
  a.textContent = url.replace(/^https?:\/\//, "");
  a.setAttribute("href", url);
  void drawQr($("groupQr"), url);
  const count = (n: number): void =>
    void ($("groupCount").textContent = n === 0 ? "No one has joined yet" : `${n} listening`);
  count(0);
  group.onListeners(count);

  let lastKey = "";
  const leader = new GroupLeader(
    group.link,
    wallClock,
    (ms, fn) => intervalScheduler.every(ms, fn),
    () => {
      const st = o.session()?.engine.state;
      const playing = o.audio.nowPlaying();
      const caption = document.getElementById("caption")?.textContent ?? "";
      return {
        tour: o.tourFolder,
        stopId: st?.atStop?.id ?? null,
        showing: !!st?.showing,
        caption,
        audio: playing?.audio ?? null,
        posS: playing?.posS ?? null,
        done: !!st?.done,
      };
    },
  );
  // say it at once when the stop, scene or story changes, not at the next tick
  const watch = intervalScheduler.every(100, () => {
    const st = o.session()?.engine.state;
    const key = `${st?.atStop?.id}|${st?.showing?.id ?? ""}|${o.audio.nowPlaying()?.audio ?? ""}`;
    if (key !== lastKey) {
      lastKey = key;
      leader.say();
    }
  });
  const stop = (): void => {
    watch();
    leader.close();
    group.close();
    panel.hidden = true;
  };
  $("groupStop").onclick = stop;
  return { group, leader, stop };
}
