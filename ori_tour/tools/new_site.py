#!/usr/bin/env python3
"""Start a new destination, or rebuild its map, with no code changes.

A destination is one folder under content/ (see docs/NEW_SITE.md):

    python3 tools/new_site.py new mitchell --title "Prehistoric Indian Village" \\
        --subtitle "Mitchell, South Dakota" --start 43.7270,-98.0270 --start-name "Visitor center"
    #   edit content/mitchell/tour.json: stops, words, scenes, sources, figures
    python3 tools/new_site.py map mitchell        # walking legs between the stops
    KOKORO_DIR=... python3 tools/make_narration.py --tour mitchell
    npm run build                                  # offline list
    #   open index.html?tour=mitchell  (meeting demo: index.html?demo=meeting&tour=mitchell)

`map` draws STRAIGHT legs (routed: false) from the start through the stops in
order, with their real lengths. A site with OpenStreetMap paths can get routed
legs and map layers later (tools/build_map.py is the Falls Park version); the
tour works the same without them.
"""
import argparse
import json
import math
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..")
TEMPLATE = os.path.join(ROOT, "templates", "new-site")


def metres(a, b):
    """Great-circle distance between two [lat, lon] points, metres."""
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371008.8 * math.asin(math.sqrt(h))


def straight_map(tour):
    pts = [("start", tour["start"]["position"])] + [
        (s["id"], s["position"]) for s in sorted(tour["stops"], key=lambda s: s["order"])
    ]
    legs = []
    for (fa, pa), (fb, pb) in zip(pts, pts[1:]):
        a, b = [pa["lat"], pa["lon"]], [pb["lat"], pb["lon"]]
        legs.append({"from": fa, "to": fb, "routed": False, "metres": round(metres(a, b)), "line": [a, b]})
    return {"attribution": "", "layers": {}, "labels": [], "legs": legs}


def cmd_new(a):
    if not a.folder.replace("-", "").isalnum() or a.folder != a.folder.lower():
        sys.exit("folder: lower-case letters, digits and dashes only")
    dst = os.path.join(a.into or os.path.join(ROOT, "content"), a.folder)
    if os.path.exists(dst):
        sys.exit(f"{dst} already exists")
    lat, lon = (float(x) for x in a.start.split(","))
    os.makedirs(os.path.join(dst, "audio"))
    shutil.copy(os.path.join(TEMPLATE, "live.json"), dst)
    text = open(os.path.join(TEMPLATE, "tour.json")).read()
    for k, v in {
        "__ID__": a.id or a.folder,
        "__TITLE__": a.title,
        "__SUBTITLE__": a.subtitle,
        "__START_NAME__": a.start_name,
    }.items():
        text = text.replace(k, json.dumps(v)[1:-1])
    tour = json.loads(text)
    here = {"lat": round(lat, 6), "lon": round(lon, 6)}
    tour["start"]["position"] = dict(here)
    for s in tour["stops"]:
        s["position"] = dict(here)
    write(os.path.join(dst, "tour.json"), tour)
    write(os.path.join(dst, "map.json"), straight_map(tour))
    print(f"made {dst}: edit tour.json, then `map`, narration and `npm run build`")


def cmd_map(a):
    pkg = os.path.join(ROOT, "content", a.folder)
    tour = json.load(open(os.path.join(pkg, "tour.json")))
    m = straight_map(tour)
    write(os.path.join(pkg, "map.json"), m)
    print(f"{a.folder}: {len(m['legs'])} legs, {sum(l['metres'] for l in m['legs'])} m")


def write(path, obj):
    with open(path, "w") as f:
        json.dump(obj, f, indent=2, ensure_ascii=False)
        f.write("\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("new", help="copy the template into content/<folder>")
    n.add_argument("folder")
    n.add_argument("--id", help="tour id the pilot counts use (default: the folder name)")
    n.add_argument("--title", required=True)
    n.add_argument("--subtitle", required=True)
    n.add_argument("--start", required=True, help="lat,lon of where the tour begins")
    n.add_argument("--start-name", default="Start")
    n.add_argument("--into", help="parent folder (default: content/); the tests use a scratch folder")
    n.set_defaults(fn=cmd_new)
    m = sub.add_parser("map", help="rebuild content/<folder>/map.json with straight legs")
    m.add_argument("folder")
    m.set_defaults(fn=cmd_map)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
