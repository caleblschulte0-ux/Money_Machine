// "Listen together" on the leading phone: start a group, show its code and
// link, and keep followers told where this phone is (src/core/groupsync.ts).
var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { GroupLeader } from "../core/groupsync.js";
import { hostGroup } from "./grouplink.js";
import { intervalScheduler, wallClock } from "./platform.js";
const $ = (id) => {
    const el = document.getElementById(id);
    if (!el)
        throw new Error(`#${id} missing`);
    return el;
};
/** The address a follower opens: listen.html on this same host, with the code. */
export function listenUrl(code) {
    const u = new URL("listen.html", location.href);
    u.search = `?g=${code}`;
    const peer = new URLSearchParams(location.search).get("peer");
    if (peer)
        u.searchParams.set("peer", peer);
    return u.href;
}
/** The listen link as a QR code, so another phone's camera joins in one look. */
async function drawQr(el, url) {
    try {
        const { qrcode } = (await import(__rewriteRelativeImportExtension(new URL("../../vendor/qr.js", import.meta.url).href)));
        const q = qrcode(0, "M");
        q.addData(url);
        q.make();
        el.innerHTML = q.createSvgTag({ margin: 2, scalable: true });
    }
    catch {
        el.hidden = true; // the code and link still work
    }
}
export async function startSharing(o) {
    const panel = $("groupPanel");
    panel.hidden = false;
    $("groupCode").textContent = "…";
    $("groupLink").textContent = "Starting a group…";
    const status = (text, ok) => {
        const el = $("groupState");
        el.textContent = ok ? "" : text;
        el.hidden = ok;
    };
    const group = await hostGroup(status);
    const url = listenUrl(group.code);
    $("groupCode").textContent = group.code.toUpperCase();
    const a = $("groupLink");
    a.textContent = url.replace(/^https?:\/\//, "");
    a.setAttribute("href", url);
    void drawQr($("groupQr"), url);
    const count = (n) => void ($("groupCount").textContent = n === 0 ? "No one has joined yet" : `${n} listening`);
    count(0);
    group.onListeners(count);
    let lastKey = "";
    const leader = new GroupLeader(group.link, wallClock, (ms, fn) => intervalScheduler.every(ms, fn), () => {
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
    });
    // say it at once when the stop, scene or story changes, not at the next tick
    const watch = intervalScheduler.every(100, () => {
        const st = o.session()?.engine.state;
        const key = `${st?.atStop?.id}|${st?.showing?.id ?? ""}|${o.audio.nowPlaying()?.audio ?? ""}`;
        if (key !== lastKey) {
            lastKey = key;
            leader.say();
        }
    });
    const stop = () => {
        watch();
        leader.close();
        group.close();
        panel.hidden = true;
    };
    $("groupStop").onclick = stop;
    return { group, leader, stop };
}
