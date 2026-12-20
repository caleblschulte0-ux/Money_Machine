// ORI tour player for browsers: boot. Loads the content package, picks a
// Display (phone or glasses) and the sources that feed the session, then
// hands everything to the portable core (src/core/session.ts).
//
//   (default)          phone display
//   ?display=glasses   600x600 glasses display
//   ?here=1            test anywhere: start with the tour moved around you
//   ?sim=1             simulator (tap the map to stand, slider to turn)
//   ?replay=synthetic  replay a walk through the real engine (or ?replay=<file in traces/>)
//   ?record=1          record this walk (GPS, compass, motion) for replay and tests
//   ?edit=1            site walk: place stops and facings on location, export tour.json
//   ?hud=1             sensor readout (always on in test-anywhere mode)
//   ?facing=off        device with no compass: arriving and standing still shows the scene
//   ?tour=<id>         another package under content/
//   ?demo=meeting      a first screen with one button: the meeting-room demo
//   ?stats=1           this phone's anonymous pilot counts on the first screen
import { startSharing } from "./groupweb.js";
import { bearing, distance, ll, offset, turn } from "../core/geo.js";
import { pilotSummary } from "../core/pilot.js";
import { relocate } from "../core/relocate.js";
import { parseTrace } from "../core/replay.js";
import { TourSession } from "../core/session.js";
import { syntheticWalk } from "../core/synthwalk.js";
import { applyPlacements, loadTour, targetBearing } from "../core/tour.js";
import { WebAudio } from "./audio.js";
import { endSummary, MeetingDemo } from "./meeting.js";
import { platform, registerOffline } from "./offline.js";
import { loadLive } from "./liveweb.js";
import { makePilot } from "./pilotweb.js";
import { browserStorage, download, fetchAssets, intervalScheduler, wallClock } from "./platform.js";
import { AccelerometerSource, CompassSource, GeolocationSource, Recorder, ReplaySources, SimulatedSensors, settleFix, } from "./sensors.js";
import { GlassesDisplay } from "./shells/glasses.js";
import { PhoneDisplay } from "./shells/phone.js";
const params = new URLSearchParams(location.search);
const TOUR_ID = (params.get("tour") ?? "falls-park").replace(/[^\w-]/g, "");
const BASE = `content/${TOUR_ID}/`;
const EDIT_KEY = `ori-tour-edits:${TOUR_ID}`;
const GLASSES = params.get("display") === "glasses";
const storage = browserStorage();
const $ = (id) => {
    const el = document.getElementById(id);
    if (!el)
        throw new Error(`#${id} missing from index.html`);
    return el;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PILOT_MODE = {
    live: "park",
    here: "here",
    sim: "sim",
    replay: "replay",
    meeting: "meeting",
};
async function main() {
    const loaded = await loadTour(BASE, fetchAssets);
    const tour = loaded.tour;
    const map = loaded.map;
    let edits = null;
    try {
        edits = JSON.parse(storage.get(EDIT_KEY) ?? "null");
    }
    catch {
        edits = null;
    }
    const editsApplied = applyPlacements(tour, map, edits);
    const live = await loadLive(BASE, tour);
    const pilot = await makePilot(tour.id);
    pilot.opened(platform());
    const audio = new WebAudio(fetchAssets);
    const phone = GLASSES ? null : new PhoneDisplay(tour, map);
    const display = phone ?? new GlassesDisplay();
    display.hud = params.get("hud") === "1";
    $("chipEdits").hidden = !editsApplied;
    document.title = `${tour.title} tour`;
    if (tour.backdrop)
        document.body.style.setProperty("--backdrop", `url("${new URL(BASE + tour.backdrop, location.href).href}")`);
    if (tour.sample) {
        const flag = document.createElement("div");
        flag.className = "sample-flag";
        flag.textContent = tour.sample;
        const top = document.getElementById("top");
        if (top)
            top.prepend(flag);
        else
            document.body.prepend(flag);
    }
    if (tour.safety.intro)
        $("introSafety").textContent = tour.safety.intro;
    $("introTitle").textContent = tour.title;
    $("introSub").textContent = tour.subtitle;
    $("introStatus").textContent = tour.status;
    const esc = (x) => x.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    $("introStops").innerHTML = tour.stops
        .map((s) => {
        const shut = live.closed.get(s.id);
        return `<li>${esc(s.name)}${shut ? ` <span class="muted">· closed today: ${esc(shut)}</span>` : ""}</li>`;
    })
        .join("");
    if (!live.open) {
        $("introClosed").hidden = false;
        $("introClosed").textContent = live.message ?? "The tour is closed today.";
        $("btnLive").disabled = true;
    }
    $("introLength").textContent =
        `${tour.stops.length} stops · about ${Math.round(map.legs.reduce((n, l) => n + l.metres, 0) / 10) * 10} m of walking path`;
    let session = null;
    let recorder = null;
    let geo = null;
    let sim = null;
    const run = async (t, m, sources, clock = wallClock) => {
        session?.stop();
        const s = new TourSession(t, { clock, scheduler: intervalScheduler, audio, display }, { requireFacing: params.get("facing") !== "off", hasMap: !GLASSES, closed: new Set(live.closed.keys()) });
        s.observe(pilot.observer());
        s.observe({ event: (e) => e.type === "tour-done" && setTimeout(showEnd, 1800) });
        if (params.get("record") === "1") {
            recorder = new Recorder(t.id);
            s.observe(recorder);
        }
        if (phone)
            phone.bind(s, m, audio);
        else
            display.bind(s);
        session = s;
        window.oriTour = { session: s, tour: t, map: m, sim: () => sim, audio };
        await s.start(sources);
        return s;
    };
    const liveSources = (compass) => {
        geo = new GeolocationSource();
        return { location: geo, heading: compass, motion: new AccelerometerSource() };
    };
    // -------------------------------------------------------------- listen together
    let sharing = null;
    const share = async () => {
        if (sharing)
            return void ($("groupPanel").hidden = false);
        try {
            sharing = await startSharing({ tourFolder: TOUR_ID, session: () => session, audio });
            const s = sharing;
            const stop = s.stop;
            s.stop = () => (stop(), (sharing = null));
            $("groupStop").onclick = () => s.stop();
        }
        catch (e) {
            $("groupLink").textContent = "";
            $("groupCode").textContent = "—";
            const st = $("groupState");
            st.hidden = false;
            st.textContent = `Couldn't start a group. ${e instanceof Error ? e.message : String(e)}`;
        }
    };
    $("btnGroup").onclick = () => void share();
    $("mtGroup").onclick = () => void share();
    // -------------------------------------------------------------- modes
    let currentMode = "live";
    let meeting = null;
    const start = async (mode) => {
        $("intro").hidden = true;
        $("endCard").hidden = true;
        audio.unlock(); // inside the tap, before any await
        currentMode = mode;
        pilot.started(PILOT_MODE[mode]);
        try {
            await navigator.wakeLock?.request("screen");
        }
        catch {
            /* not supported */
        }
        if (mode === "live") {
            await run(tour, map, liveSources(new CompassSource()));
        }
        else if (mode === "meeting") {
            meeting?.stop();
            sim = new SimulatedSensors(tour.start.position);
            // a fresh copy each run: the visited marks and the map start over
            const t = JSON.parse(JSON.stringify(tour));
            await run(t, map, { location: sim, heading: sim.heading$ });
            const s = sim;
            meeting = new MeetingDemo({
                tour: t,
                map,
                sim: s,
                session: () => session,
                audio,
                restart: () => void start("meeting"),
                showSources: () => phone?.showSources(),
            });
            void meeting.run();
        }
        else if (mode === "here") {
            await startHere();
        }
        else if (mode === "sim") {
            sim = new SimulatedSensors(tour.start.position);
            await run(tour, map, { location: sim, heading: sim.heading$ });
            const first = tour.stops[0];
            if (first)
                sim.face(bearing(tour.start.position, first.position));
            sim.set(tour.start.position, 0);
            wireSim(sim, tour, map);
        }
        else {
            const which = params.get("replay") ?? "synthetic";
            const trace = which === "synthetic"
                ? syntheticWalk(tour, map)
                : parseTrace(await fetchAssets.text(BASE + "traces/" + which.replace(/[^\w.-]/g, "")));
            const speedup = Number(params.get("speedup") ?? 4);
            const rs = new ReplaySources(trace, speedup, intervalScheduler);
            document.body.classList.add("sim");
            await run(tour, map, { location: rs.location, heading: rs.heading, motion: rs.motion }, rs.clock);
            rs.begin();
            display.notify?.(`Replaying a ${trace.source} walk at ${speedup}x`);
        }
        if (params.get("record") === "1" && phone)
            wireRecord();
        if (params.get("edit") === "1" && phone)
            wireEdit(tour, map);
    };
    // Test anywhere: wait for a decent fix and a heading, move the tour around
    // the tester with stop 1 straight ahead, and show the readout and camera.
    const startHere = async () => {
        const compass = new CompassSource();
        const err = await compass.request(); // must be the first await after the tap on iOS
        if (err)
            display.notify?.(err);
        if (phone) {
            phone.hud = true;
            void phone.toggleCamera(true);
        }
        display.hud = true;
        $("hereNote").hidden = false;
        $("hereNote").textContent = "Finding where you are… stand still for a few seconds.";
        let facing = null;
        const stopCompass = compass.start((h) => (facing = h));
        const here = await settleFix(display.notify?.bind(display));
        stopCompass();
        if (!here) {
            $("hereNote").textContent = "No GPS fix. Check location permission, step outside, and tap Re-centre.";
            return;
        }
        const moved = relocate(tour, here, { facingDeg: facing });
        const first = moved.tour.stops[0];
        $("hereNote").textContent =
            `Test layout: ${moved.tour.stops.length} stops around you, scaled to ${Math.round(moved.scale * 100)}%. ` +
                (first
                    ? `Stop 1 is ${Math.round(distance(here, first.position))} m ${facing == null ? "away" : "straight ahead"}.`
                    : "");
        $("btnRecenter").hidden = false;
        $("btnRecenter").onclick = () => void startHere();
        await run(moved.tour, moved.map, liveSources(compass));
    };
    // -------------------------------------------------------------- panels
    const wireSim = (s, t, m) => {
        if (!phone)
            return;
        $("simPanel").hidden = false;
        document.body.classList.add("sim");
        phone.routeMap.onTap = (p) => s.set(p, 0);
        $("simHeading").oninput = (e) => s.face(Number(e.target.value));
        phone.afterRender = (v) => ($("simHeading").value = String(Math.round(v.sensors.headingDeg ?? 0)));
        document.addEventListener("keydown", (e) => {
            if (e.key === "ArrowLeft")
                s.face(s.heading - 5);
            if (e.key === "ArrowRight")
                s.face(s.heading + 5);
        });
        const btn = $("simDemo");
        btn.onclick = async () => {
            btn.disabled = true;
            await demoWalk(s, t, m);
            btn.disabled = false;
        };
        if (params.get("demo"))
            btn.click();
    };
    // Walks the whole route: along each leg (audio only while moving), then
    // arrives, turns to face the landmark, stands still for the scene.
    const demoWalk = async (s, t, m) => {
        const speedup = Number(params.get("speedup") ?? 6);
        for (const leg of m.legs) {
            const stop = t.stops.find((x) => x.id === leg.to);
            if (!stop)
                continue;
            for (let i = 0; i + 1 < leg.line.length; i++) {
                const pa = leg.line[i];
                const pb = leg.line[i + 1];
                if (!pa || !pb)
                    continue;
                const a = ll(pa);
                const b = ll(pb);
                const d = distance(a, b);
                const brg = bearing(a, b);
                for (let mm = 0; mm < d; mm += 1.4 * speedup * 0.25) {
                    s.face(brg);
                    s.set(offset(a, mm, brg), 1.4);
                    await sleep(250);
                }
            }
            s.set(stop.position, 0);
            await sleep(800);
            const target = targetBearing(stop);
            while (Math.abs(turn(s.heading, target)) > 3) {
                const d = turn(s.heading, target);
                s.face(s.heading + Math.sign(d) * Math.min(6, Math.abs(d)));
                await sleep(60);
            }
            while (session && !session.engine.state.visited.has(stop.id)) {
                s.set(s.pos, 0);
                await sleep(250);
            }
            await sleep(600);
        }
    };
    const wireRecord = () => {
        $("recPanel").hidden = false;
        $("recSave").onclick = () => {
            if (!recorder)
                return;
            const note = $("hereNote").hidden ? "Recorded with ?record=1." : "Recorded in test-anywhere mode with ?record=1.";
            download(`walk-${TOUR_ID}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "")}.json`, recorder.file(note));
        };
        if (phone) {
            const prev = phone.afterRender;
            phone.afterRender = (v) => {
                prev?.(v);
                $("recInfo").textContent = `${recorder?.fixes ?? 0} GPS fixes recorded`;
            };
        }
    };
    const wireEdit = (t, m) => {
        $("editPanel").hidden = false;
        const sel = $("editStop");
        if (!sel.options.length)
            for (const s of t.stops)
                sel.add(new Option(`${s.order}. ${s.name}`, s.id));
        const cur = () => t.stops.find((x) => x.id === sel.value);
        const here = () => (geo ? geo.averaged() : sim ? sim.averaged() : null);
        const save = (stopId, patch) => {
            let all = {};
            try {
                all = JSON.parse(storage.get(EDIT_KEY) ?? "{}");
            }
            catch {
                all = {};
            }
            all[stopId] = { ...all[stopId], ...patch };
            storage.set(EDIT_KEY, JSON.stringify(all));
            applyPlacements(t, m, all);
            $("chipEdits").hidden = false;
            if (phone)
                phone.routeMap.view = null;
        };
        const info = () => {
            const s = cur();
            const a = here();
            if (!s)
                return;
            $("editInfo").textContent =
                `${s.name}: ${s.position.lat.toFixed(6)}, ${s.position.lon.toFixed(6)} facing ${Math.round(targetBearing(s))}°` +
                    (a ? ` · you: ${a.lat.toFixed(6)}, ${a.lon.toFixed(6)} (avg of ${a.n} fixes)` : "");
        };
        if (phone) {
            const prev = phone.afterRender;
            phone.afterRender = (v) => {
                prev?.(v);
                info();
            };
        }
        $("editPlace").onclick = () => {
            const a = here();
            const s = cur();
            if (!a || !s)
                return display.notify?.("No GPS fix yet.");
            s.position = { lat: +a.lat.toFixed(6), lon: +a.lon.toFixed(6) };
            save(s.id, { position: s.position });
            display.notify?.(`Stop ${s.order} placed here.`);
        };
        $("editFace").onclick = () => {
            const h = session?.engine.state.heading;
            const s = cur();
            if (h == null || !s)
                return display.notify?.("No compass reading.");
            s.facing.bearing_deg = Math.round(h);
            save(s.id, { bearing: s.facing.bearing_deg });
            display.notify?.(`Stop ${s.order} faces ${s.facing.bearing_deg}° now.`);
        };
        $("editExport").onclick = () => {
            const out = JSON.parse(JSON.stringify(t));
            const strip = (p) => (p ? p.slice(BASE.length) : null);
            for (const s of out.stops) {
                s.narration.audio = strip(s.narration.audio);
                s.narration.cues = strip(s.narration.cues);
                if (s.scene.image)
                    s.scene.image = strip(s.scene.image);
                for (const l of s.scene.layers ?? [])
                    l.src = strip(l.src) ?? l.src;
                s.placement = s.placement.replace(/^provisional/, "placed on site " + new Date().toISOString().slice(0, 10));
            }
            download("tour.json", out);
        };
        $("editReset").onclick = () => {
            storage.remove(EDIT_KEY);
            location.reload();
        };
    };
    // -------------------------------------------------------------- end of the tour
    const showEnd = () => {
        $("endSummary").textContent = endSummary(tour, map);
        const isMeeting = currentMode === "meeting";
        $("endTitle").textContent = isMeeting ? `That's the ${tour.title} tour` : "You finished the tour";
        $("endMeeting").hidden = !isMeeting;
        $("endRate").hidden = isMeeting;
        $("endCard").hidden = false;
    };
    $("endClose").onclick = () => ($("endCard").hidden = true);
    $("endAgain").onclick = () => void start("meeting");
    let rated = false;
    let stars = null;
    for (const b of Array.from($("endStars").querySelectorAll("button"))) {
        b.onclick = () => {
            if (rated)
                return;
            const n = Number(b.dataset.stars);
            if (!pilot.rate(n))
                return;
            rated = true;
            stars = n;
            for (const o of Array.from($("endStars").querySelectorAll("button")))
                o.classList.toggle("on", Number(o.dataset.stars) <= n);
        };
    }
    let answered = false;
    const answer = (yes) => {
        if (answered)
            return;
        answered = true;
        pilot.recommend(yes);
        $(yes ? "endYes" : "endNo").classList.add("on");
    };
    $("fbSend").onclick = () => {
        const kept = pilot.feedback({
            text: $("fbText").value,
            from: $("fbFrom").value,
            quoteOk: $("fbQuote").checked,
            stars: stars,
        });
        $("fbThanks").hidden = false;
        $("fbThanks").textContent = kept ? "Thank you." : "Nothing to send: type a word or two first.";
        if (kept)
            $("fbSend").disabled = true;
    };
    $("endYes").onclick = () => answer(true);
    $("endNo").onclick = () => answer(false);
    // -------------------------------------------------------------- intro
    if (params.get("demo") === "meeting") {
        // one button for a meeting: nothing else to choose
        for (const id of ["btnLive", "btnHere", "btnSim", "hereHint"])
            $(id).hidden = true;
    }
    if (params.get("stats") === "1") {
        const c = pilot.counts();
        const p = pilotSummary(c, tour.stops.map((x) => x.id));
        $("introStats").hidden = false;
        $("introStats").innerHTML =
            `<b>Pilot counts on this phone</b> (park mode only; anonymous)<br>` +
                `Started ${p.starts} · reached stop 1: ${p.reachedFirst} · reached the last stop: ${p.reachedLast} · finished ${p.completed}<br>` +
                `Rating ${p.rating ?? "none yet"}${p.ratings ? ` from ${p.ratings}` : ""} · would recommend ${p.recommendPct == null ? "none yet" : `${p.recommendPct}%`}<br>` +
                `Opened on iPhone ${c.opened.ios}, Android ${c.opened.android}, other ${c.opened.other}<br>` +
                `<button class="ghost" id="statsCsv">Download as CSV</button>`;
        $("statsCsv").onclick = () => {
            const a = document.createElement("a");
            a.href = URL.createObjectURL(new Blob([pilot.csv()], { type: "text/csv" }));
            a.download = `pilot-counts-${tour.id}.csv`;
            a.click();
        };
    }
    const preset = params.get("replay") != null
        ? "replay"
        : params.get("sim") === "1"
            ? "sim"
            : params.get("here") === "1"
                ? "here"
                : null;
    $("btnLive").onclick = () => void start(preset ?? "live");
    $("btnHere").onclick = () => void start("here");
    $("btnSim").onclick = () => void start(preset === "replay" ? "replay" : "sim");
    $("btnMeeting").onclick = () => void start("meeting");
    // ready: the buttons work from here (a closed tour keeps "Start at the park" off)
    for (const id of ["btnMeeting", "btnLive", "btnHere", "btnSim"])
        $(id).disabled = id === "btnLive" && !live.open;
    $("introLoading").hidden = true;
    const auto = params.get("autostart");
    if (auto === "sim" || auto === "replay")
        void start(auto);
    // Offline: a service worker caches the app and the whole package (narration
    // audio included) on first load, so the tour runs with no signal.
    registerOffline({
        off: params.get("offline") === "off",
        idle: () => !$("intro").hidden && !session,
        notify: (t) => display.notify?.(t),
    });
}
main().catch((e) => {
    // the package did not load (no signal on a first visit, or a bad deploy): say so and offer a retry
    const note = document.getElementById("introLoading");
    const why = e instanceof Error ? e.message : String(e);
    if (note) {
        note.classList.add("bad");
        note.innerHTML = `The tour could not load (${why.replace(/[<>&]/g, "")}). Check the signal and <a href="" style="color:inherit">try again</a>.`;
    }
    else
        document.body.innerHTML = `<p style="padding:24px;color:#fff">Could not load the tour: ${why}</p>`;
});
