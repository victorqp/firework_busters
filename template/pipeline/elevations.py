"""Straight pictures of whole rows of houses, to scale, put together from street photos: to read fronts from, house by house.

Every six metres the best photo is taken that looks at that piece of wall with nothing in between. Yellow numbers are metres from the
left end, red ones height, and below each house is its number and the height of its wall in the map: where the picture shows that wall
higher or lower, measure heights in proportion. The pictures stay on your computer.

Usage: python elevations.py regions/<region>.json "<street>" <folder> [pixels per metre]
"""
import gzip
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from shapely import STRtree
from shapely.geometry import LineString

from facades import ROOT, TO_RD, load_photo, project
from fronts import front
from mapillary import token


def rows(homes):
    """Fronts in one line: [(left, right, outward direction, [(from, to, number, height)])]."""
    out, left = [], sorted(homes, key=lambda h: (round(math.degrees(math.atan2(*h[0][3])) / 8), h[0][0]))
    while left:
        (a, c, top, n), number = left.pop(0)
        ux, uy = -n[1], n[0]
        group, grown = [(a, c, top, number)], True
        while grown:
            grown = False
            for other in list(left):
                (p, q, high, m), nr = other
                near = min(math.dist(e, f) for g in group for e in g[:2] for f in (p, q))
                if m[0] * n[0] + m[1] * n[1] > .995 and abs((p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1]) < 2.5 and near < 9:
                    group.append((p, q, high, nr))
                    left.remove(other)
                    grown = True
        along = lambda p: (p[0] - a[0]) * ux + (p[1] - a[1]) * uy
        lo, hi = min(along(g[0]) for g in group), max(along(g[1]) for g in group)
        out.append(((a[0] + ux * lo, a[1] + uy * lo), (a[0] + ux * hi, a[1] + uy * hi), n,
                    sorted((along(g[0]) - lo, along(g[1]) - lo, g[3], g[2]) for g in group)))
    return out


def main():
    cfg, street, folder = json.loads(Path(sys.argv[1]).read_text()), sys.argv[2], Path(sys.argv[3])
    px = int(sys.argv[4]) if len(sys.argv) > 4 else 30
    folder.mkdir(parents=True, exist_ok=True)
    world = json.loads(gzip.decompress((ROOT / "data" / "regions" / cfg["id"] / "world.json.gz").read_bytes()))
    ox, oy = world["origin"]
    every = [b for c in world["chunks"].values() for b in c["buildings"] if b["d"] >= 0]
    fronts = [(front(b, (0, 0)), b) for b in every]
    homes = [(f, b["n"]) for f, b in fronts if f and b["q"] >= 0 and world["names"][b["q"]] == street and b["n"]]
    if not homes:
        raise SystemExit(f"No houses at {street}")
    shots = [(m["id"], *(m.get("computed_geometry") or m["geometry"])["coordinates"], m["captured_at"])
             for m in json.loads((ROOT / "data" / "raw" / cfg["id"] / "mapillary.json").read_text()) if m["is_pano"]]
    x, y = TO_RD.transform([s[1] for s in shots], [s[2] for s in shots])
    x, y = np.array(x) - ox, np.array(y) - oy
    walls, auth = STRtree([LineString(f[:2]) for f, _ in fronts if f]), token()
    for k, (a, c, (nx, ny), houses) in enumerate(rows(homes)):
        long, high = math.dist(a, c), max(h[3] for h in houses) * 1.35 + 1
        ux, uy = (c[0] - a[0]) / long, (c[1] - a[1]) / long
        wide, tall, seen = int(long * px) + 1, int(high * px), 0
        picture = np.full((tall, wide, 3), 45, np.uint8)
        for s in np.arange(0, long, 6):
            e = min(s + 6, long)
            mx, my = a[0] + ux * (s + e) / 2, a[1] + uy * (s + e) / 2
            far = np.hypot(x - mx, y - my)
            facing = ((x - mx) * nx + (y - my) * ny) / np.maximum(far, .1)
            cost = np.where((far > 4) & (far < 45) & (facing > .5), abs(far - 15) + (1 - facing) * 30 - 3 * (np.array([q[3] for q in shots]) > 1.7e12), np.inf)
            for i in np.argsort(cost)[:10]:
                if not np.isfinite(cost[i]) or len(walls.query(LineString([(x[i], y[i]), (mx + nx * .6, my + ny * .6)]), predicate="intersects")):
                    continue
                photo = load_photo(shots[i][0], auth)
                if not photo:
                    continue
                c0, c1 = int(s * px), min(wide, int(e * px) + 1)
                u, z = np.meshgrid((np.arange(c0, c1) + .5) / px, high - .7 - np.arange(tall) / px)
                rays = np.stack([a[0] + ux * u - x[i], a[1] + uy * u - y[i], z - 2.1], -1).reshape(-1, 3)
                at = np.nan_to_num(project(photo[0], photo[1].shape, rays)).astype(int)
                rows_, cols = photo[1].shape[:2]
                picture[:, c0:c1] = photo[1][np.clip(at[:, 1], 0, rows_ - 1), np.clip(at[:, 0], 0, cols - 1)].reshape(tall, c1 - c0, 3)
                seen += 1
                break
        image = Image.new("RGB", (wide, tall + 30), "#222")
        image.paste(Image.fromarray(picture), (0, 0))
        draw = ImageDraw.Draw(image)
        for m in range(0, int(long) + 1, 5):
            draw.text((m * px + 2, tall + 2), str(m), fill="yellow")
        for z in range(0, int(high), 3):
            draw.text((2, int((high - .7 - z) * px) - 6), str(z), fill="red")
        for lo, hi, number, top in houses:
            draw.line([(lo * px, tall), (lo * px, tall + 30)], fill="#39a0ff")
            draw.text(((lo + hi) / 2 * px - 10, tall + 15), f"{number} ({top:.1f} m)", fill="white")
        name = folder / f"{street} {houses[0][2]} to {houses[-1][2]}.png"
        image.save(name)
        print(f"{name}: {len(houses)} houses over {long:.0f} m, looking {math.degrees(math.atan2(nx, ny)) % 360:.0f} degrees, {seen} of {math.ceil(long / 6)} pieces seen")


if __name__ == "__main__":
    main()
