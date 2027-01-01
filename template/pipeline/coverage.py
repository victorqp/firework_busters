"""How much of every street was really made from photos, and what was left out although there are photos.
One total for a whole map hides a neighbourhood where nothing was done, so this counts per street.

Usage: python coverage.py regions/<region>.json [all]   -> exit code 1 when a street with photos was forgotten.
"""
import gzip
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

from shapely import STRtree
from shapely.geometry import Point

from facades import TO_RD
from fronts import rows

ROOT = Path(__file__).resolve().parents[2]
NEAR, FACING, ENOUGH = 30, .6, 3  # metres, cosine of the angle to the wall, photos


def photos(raw, origin):
    """Place, direction and kind of every photo that is known."""
    out = []
    for m in json.loads((raw / "mapillary.json").read_text()):
        lon, lat = (m.get("computed_geometry") or m["geometry"])["coordinates"]
        x, y = TO_RD.transform(lon, lat)
        out.append((x, y, m.get("computed_compass_angle") or m.get("compass_angle") or 0, bool(m.get("is_pano")), m["captured_at"] / 31556952000 + 1970))
    return out


def main():
    region = json.loads(Path(sys.argv[1]).read_text())["id"]
    raw, book = ROOT / "data" / "raw" / region, ROOT / "regions" / f"{region}.looks.json"
    world = json.loads(gzip.decompress((ROOT / "data" / "regions" / region / "world.json.gz").read_bytes()))
    looks = json.loads(book.read_text()) if book.exists() else {}
    fronts, styles, seen = looks.get("fronts", {}), looks.get("houses", {}), json.loads((raw / "looks.json").read_text()) if (raw / "looks.json").exists() else {}
    unread = set(looks.get("unreadable", []))  # looked at, but the photos show too little
    shots = photos(raw, world["origin"])
    tree, known = STRtree([Point(s[:2]) for s in shots]), {b["id"]: b for c in world["chunks"].values() for b in c["buildings"]}
    table = defaultdict(lambda: defaultdict(int))
    for row in rows(world):
        for i, f in row:
            b = known[i]
            if b["q"] < 0 or not b.get("n"):
                continue
            (ax, ay), (bx, by), n = f[0][:2], f[1][:2], f[3]
            mx, my, good = (ax + bx) / 2, (ay + by) / 2, 0
            for k in tree.query(Point(mx, my), "dwithin", NEAR):
                x, y, way, pano, when = shots[k]
                if when < b["y"] + 1:
                    continue  # taken before the house was finished: it shows a building site
                d = math.hypot(x - mx, y - my) or 1
                facing = ((x - mx) * n[0] + (y - my) * n[1]) / d
                turned = abs((math.degrees(math.atan2(mx - x, my - y)) - way + 180) % 360 - 180)
                good += d > 4 and facing > FACING and (pano or turned < 30)
            t = table[world["names"][b["q"]]]
            t["homes"] += 1
            t["front"] += i in fronts
            t["wall"] += i in styles or i in seen
            t["unreadable"] += i in unread and i not in fronts
            t["forgotten"] += good >= ENOUGH and i not in fronts and i not in unread
            t["no photo"] += good < ENOUGH and i not in fronts
    total, bad = defaultdict(int), []
    for s, t in sorted(table.items(), key=lambda v: -v[1]["forgotten"]):
        for k, v in t.items():
            total[k] += v
        if t["forgotten"] > max(3, .15 * t["homes"]):
            bad.append(s)
        if "all" in sys.argv or s in bad:
            print(f"  {s:28}", ", ".join(f"{k} {v}" for k, v in t.items() if v))
    print(f"{region}: {dict(total)}; streets forgotten: {len(bad)} of {len(table)}")
    return bool(bad)


if __name__ == "__main__":
    sys.exit(main())
