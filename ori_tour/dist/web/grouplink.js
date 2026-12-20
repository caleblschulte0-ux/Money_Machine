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
/** Rendezvous servers to try, in order: `?peer=host:port`, else config/group.json `peers`, else PeerJS's public one. */
async function servers() {
    const local = new URLSearchParams(location.search).get("peer");
    if (local) {
        const [host, port] = local.split(":");
        return [{ host, port: Number(port ?? 9000), path: "/", secure: location.protocol === "https:" }];
    }
    try {
        const r = await fetchSoon("config/group.json", 3000);
        if (r.ok) {
            const cfg = (await r.json());
            if (Array.isArray(cfg.peers) && cfg.peers.length)
                return cfg.peers;
        }
    }
    catch {
        /* fall through to PeerJS's public server */
    }
    return [{}];
}
let PeerClass = null;
async function peerClass() {
    PeerClass ??= (await import(__rewriteRelativeImportExtension(new URL("../../vendor/peerjs.js", import.meta.url).href))).Peer;
    return PeerClass;
}
export class GroupError extends Error {
    kind;
    constructor(kind, message) {
        super(message);
        this.kind = kind;
    }
}
/** Plain words for what went wrong, for a visitor, not a developer. */
export const NO_SERVER = "Can't reach the group server from this network. Try Wi-Fi or mobile data, or each phone can play the tour on its own.";
async function openPeer(id, server) {
    const Peer = await peerClass();
    return new Promise((resolve, reject) => {
        const p = id ? new Peer(id, server) : new Peer(undefined, server);
        const t = setTimeout(() => (p.destroy(), reject(new GroupError("no-server", NO_SERVER))), 10000);
        p.on("open", () => (clearTimeout(t), resolve(p)));
        p.on("error", (e) => {
            clearTimeout(t);
            if (e.type === "unavailable-id")
                reject(new GroupError("taken", "that group code is taken"));
            else if (["network", "server-error", "socket-error", "socket-closed", "browser-incompatible"].includes(e.type ?? ""))
                reject(new GroupError("no-server", NO_SERVER));
            else
                reject(new GroupError("other", e.message ?? String(e.type)));
            p.destroy();
        });
    });
}
/** A peer on the first server that answers. */
async function anyPeer(id) {
    let last = null;
    for (const server of await servers()) {
        try {
            return { peer: await openPeer(id, server), server };
        }
        catch (e) {
            if (e instanceof GroupError && e.kind === "taken")
                throw e;
            last = e;
        }
    }
    throw last instanceof GroupError ? last : new GroupError("no-server", NO_SERVER);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const CODE_KEY = "ori.group.code";
/**
 * Start a group on this phone; others join with the code. A page reload
 * keeps the same code (sessionStorage), so listeners find it again.
 */
export async function hostGroup(status = () => { }) {
    let code = cleanCode(sessionStorage.getItem(CODE_KEY) ?? "") || newCode();
    let got = null;
    for (let i = 0; i < 6 && !got; i++) {
        try {
            got = await anyPeer(peerId(code));
        }
        catch (e) {
            if (!(e instanceof GroupError && e.kind === "taken"))
                throw e;
            // after a reload the server may still hold our old code for a moment
            if (i < 2 && sessionStorage.getItem(CODE_KEY) === code)
                await wait(1500);
            else
                code = newCode();
        }
    }
    if (!got)
        throw new GroupError("other", "no free group code; try again");
    sessionStorage.setItem(CODE_KEY, code);
    const conns = new Set();
    const fns = [];
    let count = () => { };
    const p = got.peer;
    let closed = false;
    const say = () => count(conns.size);
    p.on("connection", (c) => {
        c.on("open", () => (conns.add(c), say()));
        c.on("close", () => (conns.delete(c), say()));
        c.on("error", () => (conns.delete(c), say()));
        c.on("data", (d) => {
            if (isGroupMessage(d))
                for (const f of fns)
                    f(d, (r) => c.open && c.send(r));
        });
    });
    // the server link dropped: phones already listening stay connected phone to phone; new ones wait
    p.on("disconnected", () => {
        if (closed)
            return;
        status("Lost the group server. Phones already listening keep playing; reconnecting so others can join…", false);
        const retry = (n) => {
            if (closed)
                return;
            try {
                p.reconnect();
            }
            catch {
                /* try again below */
            }
            setTimeout(() => !closed && p.disconnected && retry(n + 1), Math.min(10000, 1000 * 2 ** n));
        };
        retry(0);
    });
    p.on("open", () => !closed && status("Ready", true));
    status("Ready", true);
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
        close: () => {
            closed = true;
            sessionStorage.removeItem(CODE_KEY);
            p.destroy();
        },
    };
}
/** With no word from the leader this long, the follower reconnects, ms. */
export const REJOIN_SILENT_MS = 6000;
/**
 * Join the group with this code and STAY joined: a dropped connection, a
 * leader page reload or a network change is retried on its own, with the
 * status said in plain words. Resolves once first connected; rejects only if
 * the first try finds no such group or no server.
 */
export async function joinGroup(code, status = () => { }) {
    const target = peerId(cleanCode(code));
    const fns = [];
    let peer = null;
    let conn = null;
    let heard = Date.now();
    let closed = false;
    let attempt = 0;
    let reconnecting = false;
    const connectOnce = async () => {
        if (!peer || peer.destroyed)
            peer = (await anyPeer()).peer;
        else if (peer.disconnected)
            peer.reconnect();
        const p = peer;
        conn = await new Promise((resolve, reject) => {
            const c = p.connect(target, { reliable: false });
            const t = setTimeout(() => (c.close(), reject(new GroupError("no-group", "No group with that code is open."))), 10000);
            const onErr = (e) => {
                clearTimeout(t);
                reject(e.type === "peer-unavailable"
                    ? new GroupError("no-group", "No group with that code is open.")
                    : new GroupError("no-server", NO_SERVER));
            };
            p.on("error", onErr);
            c.on("open", () => (clearTimeout(t), resolve(c)));
        });
        heard = Date.now();
        const c = conn;
        c.on("data", (d) => {
            if (c !== conn || !isGroupMessage(d))
                return;
            heard = Date.now();
            for (const f of fns)
                f(d);
        });
        c.on("close", () => c === conn && void rejoin());
    };
    const rejoin = async () => {
        if (closed || reconnecting)
            return;
        reconnecting = true;
        conn = null;
        while (!closed) {
            attempt++;
            status(attempt === 1 ? "Lost the leading phone. Reconnecting…" : `Lost the leading phone. Trying again (${attempt})…`, false);
            await wait(Math.min(10000, 1000 * 2 ** Math.min(attempt - 1, 4)));
            try {
                if (peer && peer.destroyed)
                    peer = null;
                await connectOnce();
                attempt = 0;
                status("Back with the group", true);
                break;
            }
            catch {
                // a page reload on the leader: its code comes back in a second or two; keep trying
                if (attempt >= 3 && peer) {
                    peer.destroy();
                    peer = null;
                }
            }
        }
        reconnecting = false;
    };
    status("Joining…", false);
    await connectOnce();
    status("With the group", true);
    const watchdog = setInterval(() => {
        if (!closed && !reconnecting && Date.now() - heard > REJOIN_SILENT_MS) {
            conn?.close();
            void rejoin();
        }
    }, 1000);
    return {
        link: {
            send: (m) => {
                if (conn?.open)
                    conn.send(m);
            },
            onMessage: (fn) => {
                fns.push(fn);
                return () => void fns.splice(fns.indexOf(fn), 1);
            },
        },
        close: () => {
            closed = true;
            clearInterval(watchdog);
            peer?.destroy();
        },
    };
}
export { GROUP_PROTOCOL };
