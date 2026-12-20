// The web port of a group link (src/core/groupsync.ts): WebRTC data channels
// between phones, found through a PeerJS signalling server. The leader's phone
// takes the peer id "ori-<code>"; followers connect to it. Audio and scene
// files are not sent: every phone loads them from the tour's own address.
//
// The signalling server is config/group.json (default: PeerJS's free public
// server, no account). `?peer=host:port` points a test at a local one. Once
// two phones are connected the data goes phone to phone (or through PeerJS's
// public relay when a network blocks that).
var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { GROUP_PROTOCOL, isGroupMessage } from "../core/groupsync.js";
import { fetchSoon } from "./platform.js";
/** Codes people can read aloud: no 0/o, 1/l/i. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => ALPHABET[b % ALPHABET.length]).join("");
export const cleanCode = (raw) => raw
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 8);
const peerId = (code) => `ori-group-${code}`;
async function peerOptions() {
    const local = new URLSearchParams(location.search).get("peer");
    if (local) {
        const [host, port] = local.split(":");
        return { host, port: Number(port ?? 9000), path: "/", secure: location.protocol === "https:" };
    }
    try {
        const r = await fetchSoon("config/group.json", 3000);
        if (r.ok)
            return (await r.json()).peer ?? {};
    }
    catch {
        /* PeerJS defaults: its public server */
    }
    return {};
}
async function makePeer(id) {
    const mod = (await import(__rewriteRelativeImportExtension(new URL("../../vendor/peerjs.js", import.meta.url).href)));
    const opts = await peerOptions();
    return new Promise((resolve, reject) => {
        const p = id ? new mod.Peer(id, opts) : new mod.Peer(undefined, opts);
        const t = setTimeout(() => reject(new Error("could not reach the group server")), 12000);
        p.on("open", () => (clearTimeout(t), resolve(p)));
        p.on("error", (e) => {
            clearTimeout(t);
            reject(new Error(e.type === "unavailable-id" ? "that group code is taken" : (e.message ?? String(e.type))));
        });
    });
}
/** Start a group on this phone; others join with the code. */
export async function hostGroup() {
    let peer = null;
    let code = "";
    for (let i = 0; i < 3 && !peer; i++) {
        code = newCode();
        try {
            peer = await makePeer(peerId(code));
        }
        catch (e) {
            if (!(e instanceof Error && /taken/.test(e.message)))
                throw e;
        }
    }
    if (!peer)
        throw new Error("no free group code; try again");
    const conns = new Set();
    const fns = [];
    let count = () => { };
    const p = peer;
    p.on("connection", (c) => {
        c.on("open", () => (conns.add(c), count(conns.size)));
        c.on("close", () => (conns.delete(c), count(conns.size)));
        c.on("error", () => (conns.delete(c), count(conns.size)));
        c.on("data", (d) => {
            if (isGroupMessage(d))
                for (const f of fns)
                    f(d, (r) => c.open && c.send(r));
        });
    });
    p.on("disconnected", () => p.reconnect()); // the signalling socket dropped; data channels stay up
    return {
        code,
        link: {
            send: (m) => {
                for (const c of conns)
                    if (c.open)
                        c.send(m);
            },
            onMessage: (fn) => {
                fns.push(fn);
                return () => void fns.splice(fns.indexOf(fn), 1);
            },
        },
        listeners: () => conns.size,
        onListeners: (fn) => void (count = fn),
        close: () => p.destroy(),
    };
}
/** Join the group with this code. Resolves once the channel to the leader is open. */
export async function joinGroup(code, onLost) {
    const peer = await makePeer();
    const fns = [];
    const conn = await new Promise((resolve, reject) => {
        const c = peer.connect(peerId(cleanCode(code)), { reliable: false });
        const t = setTimeout(() => reject(new Error("no group with that code is open")), 12000);
        peer.on("error", (e) => {
            clearTimeout(t);
            reject(new Error(e.type === "peer-unavailable" ? "no group with that code is open" : (e.message ?? "")));
        });
        c.on("open", () => (clearTimeout(t), resolve(c)));
    });
    conn.on("data", (d) => {
        if (isGroupMessage(d))
            for (const f of fns)
                f(d);
    });
    conn.on("close", onLost);
    peer.on("disconnected", () => peer.reconnect());
    return {
        link: {
            send: (m) => conn.open && conn.send(m),
            onMessage: (fn) => {
                fns.push(fn);
                return () => void fns.splice(fns.indexOf(fn), 1);
            },
        },
        close: () => peer.destroy(),
    };
}
export { GROUP_PROTOCOL };
