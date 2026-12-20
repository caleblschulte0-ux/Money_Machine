// listen.html: a follower phone. Joins the leader's group with its code,
// plays the leader's story where the leader is (src/core/groupsync.ts), and
// shows the leader's stop and scene. It runs no tour of its own: no GPS, no
// compass. The scene shows only while the LEADER is still and facing (the
// stand-still rule travels with the group).
import { GroupFollower } from "../core/groupsync.js";
import { loadTour } from "../core/tour.js";
import { SyncAudio } from "./audio.js";
import { cleanCode, joinGroup } from "./grouplink.js";
import { fetchAssets, intervalScheduler, wallClock } from "./platform.js";
import { renderScene } from "./scene.js";
const $ = (id) => {
    const el = document.getElementById(id);
    if (!el)
        throw new Error(`#${id} missing from listen.html`);
    return el;
};
const params = new URLSearchParams(location.search);
const codeIn = $("code");
codeIn.value = cleanCode(params.get("g") ?? "").toUpperCase();
let group = null;
let follower = null;
const player = new SyncAudio();
const tours = new Map();
let shownScene = "";
const tourOf = (folder) => {
    const clean = folder.replace(/[^\w-]/g, "");
    let p = tours.get(clean);
    if (!p) {
        p = loadTour(`content/${clean}/`, fetchAssets)
            .then((r) => r.tour)
            .catch(() => null);
        tours.set(clean, p);
    }
    return p;
};
// what the link says about the connection, in plain words (grouplink.ts)
let net = { text: "Joining…", ok: false };
function draw(v) {
    const s = v.state;
    const status = $("lStatus");
    if (!net.ok) {
        status.textContent = net.text;
        status.className = "chip warn";
    }
    else if (!v.connected) {
        status.textContent = s ? "Waiting for the leading phone…" : "Connected. Waiting for the tour to start…";
        status.className = "chip warn";
    }
    else {
        const drift = v.driftMs == null ? "" : ` · ${Math.abs(v.driftMs) <= 40 ? "in sync" : `${v.driftMs} ms`}`;
        status.textContent = `With the group${drift}`;
        status.className = "chip ok";
    }
    if (!s)
        return;
    void tourOf(s.tour).then((tour) => {
        if (!tour)
            return;
        document.title = `${tour.title} · listening`;
        $("lTitle").textContent = tour.title;
        const stop = tour.stops.find((x) => x.id === s.stopId) ?? null;
        $("lStop").textContent = stop ? stop.name : s.done ? "That's the tour" : "Walking to the next stop";
        $("lWait").hidden = !!stop || s.done;
        const lens = $("lens");
        const key = s.showing && stop ? stop.id : "";
        if (key !== shownScene) {
            shownScene = key;
            lens.hidden = !key;
            if (stop && key)
                renderScene(lens, stop);
        }
    });
    const cap = $("caption");
    cap.textContent = s.caption;
    cap.hidden = !s.caption;
}
async function join() {
    const code = cleanCode(codeIn.value);
    if (code.length < 4)
        return void ($("joinNote").textContent = "Type the code on the leading phone.");
    player.unlock(); // inside the tap, so the story can play later without one (iPhone)
    $("btnJoin").setAttribute("disabled", "");
    $("joinNote").textContent = "Joining…";
    try {
        group = await joinGroup(code, (text, ok) => {
            net = { text, ok };
            draw(follower?.view() ?? emptyView());
        });
    }
    catch (e) {
        $("btnJoin").removeAttribute("disabled");
        $("joinNote").textContent = e instanceof Error ? e.message : String(e);
        return;
    }
    $("join").hidden = true;
    $("follow").hidden = false;
    follower = new GroupFollower(group.link, wallClock, (ms, fn) => intervalScheduler.every(ms, fn), player, draw);
    window.oriListen = { follower, player };
}
const emptyView = () => ({ state: null, connected: false, offsetMs: null, rttMs: null, driftMs: null });
$("btnJoin").onclick = () => void join();
codeIn.addEventListener("keydown", (e) => e.key === "Enter" && void join());
$("lMute").onclick = () => {
    player.muted = !player.muted;
    player.el.muted = player.muted;
    $("lMute").textContent = player.muted ? "Sound off" : "Sound on";
};
$("lLeave").onclick = () => {
    follower?.close();
    group?.close();
    location.href = "index.html";
};
