// ORI pilot collector: a Cloudflare Worker (free plan) with one D1 table.
// The rules for what is kept live in src/core/collect.ts and are tested there
// and here (test/collect.test.ts). Deploying is in collector/README.md.
//
//   POST /e                      one pilot event (the phone's sendBeacon)
//   GET  /export?token=...       every kept event as JSON lines
//   GET  /health                 "ok" and the event count
//
// Nothing about the request is stored: not the IP, not the user agent, not
// the time. Only the cleaned event and the day it arrived (Sioux Falls time).

import { acceptEvent, exportLines, COLLECT_MAX_BYTES } from "../src/core/collect.ts";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

const tours = (env) =>
  new Set(
    String(env.TOURS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );

/** Constant-time string compare, so the export token can't be guessed by timing. */
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length || !a) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function handle(request, env, now = new Date()) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  if (request.method === "POST" && url.pathname === "/e") {
    const text = await request.text();
    if (text.length > COLLECT_MAX_BYTES) return new Response("too big", { status: 413, headers: CORS });
    let raw;
    try {
      raw = JSON.parse(text);
    } catch {
      return new Response("not json", { status: 400, headers: CORS });
    }
    const e = acceptEvent(raw, now, tours(env));
    if (!e) return new Response("not a pilot event", { status: 422, headers: CORS });
    await env.DB.prepare("INSERT INTO events (day, body) VALUES (?1, ?2)").bind(e.day, JSON.stringify(e)).run();
    return new Response(null, { status: 204, headers: CORS });
  }

  if (request.method === "GET" && url.pathname === "/export") {
    if (!same(url.searchParams.get("token") ?? "", env.EXPORT_TOKEN)) return new Response("no", { status: 403 });
    const { results } = await env.DB.prepare("SELECT body FROM events ORDER BY id").all();
    const events = results.map((r) => JSON.parse(r.body));
    return new Response(exportLines(events), {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "content-disposition": 'attachment; filename="ori-pilot-events.jsonl"',
      },
    });
  }

  if (request.method === "GET" && url.pathname === "/health") {
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM events").first();
    return new Response(`ok ${row?.n ?? 0}\n`);
  }

  return new Response("not found", { status: 404 });
}

export default { fetch: (request, env) => handle(request, env) };
