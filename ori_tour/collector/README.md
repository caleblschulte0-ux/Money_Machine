# ORI pilot collector

Where the tour's anonymous pilot events go during the Falls Park pilot. The
phone sends one small JSON event per moment (opened, started, reached a stop,
finished, rating, would-recommend, figure placement, optional feedback) to
`config/pilot.json`'s `report_url`. This Worker keeps the cleaned event and
the **day** it arrived in Sioux Falls, and nothing else: no IP address, no
user agent, no time of day. The rules are `src/core/collect.ts`, tested in
`test/collect.test.ts` against this very handler.

Free plan: Cloudflare Workers (100,000 requests a day) and D1 (100,000 row
writes a day, 5 GB). A busy pilot day is a few thousand events. No card.

## Deploy (about ten minutes, once)

Needs a free Cloudflare account in ORI's name (openrangeinteractive@gmail.com)
and Node on any computer.

```bash
cd ori_tour/collector
npx wrangler login                       # opens the browser once
npx wrangler d1 create ori-pilot         # prints a database_id
#   paste that id into wrangler.toml (database_id = "...")
npx wrangler d1 execute ori-pilot --remote --file=schema.sql
npx wrangler secret put EXPORT_TOKEN     # type a long random string; keep it in ORI's password list
npx wrangler deploy                      # prints https://ori-pilot.<account>.workers.dev
```

Then set `report_url` in `ori_tour/config/pilot.json` to
`https://ori-pilot.<account>.workers.dev/e`, commit, and check
`https://ori-pilot.<account>.workers.dev/health` says `ok`.

## Get the numbers

```bash
curl -o events.jsonl "https://ori-pilot.<account>.workers.dev/export?token=<EXPORT_TOKEN>"
python3 make_results.py events.jsonl --out results.html
```

`make_results.py` is the results-page generator in the project files
(`ori/plan/2027/results-page/`). The export is one event per line, oldest
first, exactly the shape it reads (checked end to end on 2026-12-16).

## Turning it off

Clear `report_url` in `config/pilot.json` and phones stop sending at their
next load. `npx wrangler delete` removes the Worker; the D1 data stays until
`npx wrangler d1 delete ori-pilot`.
