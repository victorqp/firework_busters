"""Heights of trees and bushes from two sources that check each other: the register of the city, which notes a class such as
9-12 m, and the national laser scan. The class is an estimate of years ago and its upper end is the height of very few; the
newest scan sees whole crowns and knows what was planted or cut since, but may also hit the roof next to a young tree.
"""
import json
import math

import numpy as np
from pyproj import Transformer
from shapely import STRtree
from shapely.geometry import MultiPoint, Point, Polygon

YOUNG = 4  # metres: a tree nobody measured and the laser did not see


def classes(raw):
    """Place in the national grid -> (lowest, highest) metres as noted, for every tree in the register."""
    path, out = raw / "city_bomen.json", {}
    if not path.exists():
        return out
    to_rd = Transformer.from_crs(4326, 28992, always_xy=True)
    for t in json.loads(path.read_text()):
        n = [int(v) for v in "".join(c if c.isdigit() else " " for c in t.get("hoogte") or "").split()]
        if n:
            x, y = to_rd.transform(*t["geo_shape"]["geometry"]["coordinates"])
            # One number with a sign, as in ">24", is where the class begins; without it, it is the height itself.
            out[round(x, 1), round(y, 1)] = (n[0], n[-1]) if len(n) > 1 else (n[0], n[0] + 8) if ">" in t["hoogte"] else (n[0] * .8, n[0])
    return out


def tree(noted, seen):
    """`noted`: the class or None; `seen`: what the laser saw, or NaN."""
    found = seen if seen == seen and seen > 2.5 else 0
    if not noted:
        return round(min(found, 32)) if found else YOUNG
    low, high = noted
    if not found:
        return YOUNG  # cut down since it was noted, or planted after the scan
    return max(3, round(min(max(found, low * .6), high * 1.35)))


def bush(rings, heights, origin, cm):
    """The height of a hedge or bed: the laser inside its outline, as long as that is within reason of what was noted."""
    shape = Polygon(rings[0], rings[1:]).buffer(0)
    inner = shape.buffer(-.25) if shape.area > 3 else shape
    if inner.is_empty:
        inner = shape
    x0, y0, x1, y1 = inner.bounds
    step, tops = max(.5, math.sqrt(max(shape.area, 1)) / 9), []
    for x in np.arange(x0 + .2, x1, step):
        for y in np.arange(y0 + .2, y1, step):
            if inner.contains(Point(x, y)):
                top = heights.above(x + origin[0], y + origin[1], .25)
                if top == top:
                    tops.append(top)
    fair = [t for t in tops if .15 <= t <= 4]
    if len(fair) < max(3, .4 * len(tops)):
        return cm
    # Trees above a bed are not the bed; the lower half of what was seen is.
    return int(min(max(np.percentile(fair, 60) * 100, cm * .5), cm * 1.6))


USUAL = 90  # cm, what build.py gives a wall it could not measure


def high_walls(chunks, heights, origin):
    """Walls higher than a person, which were taken for the house or tree beside them: where one stands clear of every
    building and the laser sees the same height all along, that is how high it is."""
    shapes = [MultiPoint([((b["o"][0] + b["v"][i]) / 100, (b["o"][1] + b["v"][i + 1]) / 100) for i in range(0, len(b["v"]), 3)]).convex_hull
              for c in chunks.values() for b in c["buildings"]]
    if not shapes:
        return 0
    near, n = STRtree(shapes), 0
    for c in chunks.values():
        for p in c["props"].get("wall", []):
            ring = np.cumsum(np.array(p[0][0], float).reshape(-1, 2), 0) / 100
            if p[1] != USUAL or len(ring) < 3:
                continue
            edge = Polygon(ring).exterior
            at = [edge.interpolate(d) for d in np.arange(0, edge.length, .4)]
            tops = [t for q in at if shapes[near.nearest(q)].distance(q) > .9 and (t := heights.above(q.x + origin[0], q.y + origin[1], .1)) == t]
            if len(tops) >= 4 and 1.3 <= np.median(tops) <= 3.4 and np.percentile(tops, 80) - np.percentile(tops, 20) < .6:
                p[1] = round(float(np.median(tops)) * 100)
                n += 1
    return n


def measure(chunks, raw, heights, origin):
    """Give all trees and bushes of a map the height they have. Returns how many changed."""
    noted, trees, beds = classes(raw), 0, 0
    for c in chunks.values():
        for t in c["props"].get("tree", []):
            x, y = t[0] / 100 + origin[0], t[1] / 100 + origin[1]
            known = next((noted[k] for dx in (0, .1, -.1) for dy in (0, .1, -.1) if (k := (round(x + dx, 1), round(y + dy, 1))) in noted), None)
            h = tree(known, heights.above(x, y, 1.5))
            trees += h != t[2]
            t[2] = h
        for s in c["props"].get("shrub", []):
            rings = [np.cumsum(np.array(r, float).reshape(-1, 2), 0) / 100 for r in s[2]]
            if len(s) < 4:
                s.append(s[1])  # what was noted, to measure from again
            if len(rings[0]) > 2:
                h = bush(rings, heights, origin, s[3])
                beds += abs(h - s[1]) > 10
                s[1] = h
    print(f"heights measured: {trees} trees and {beds} hedges or beds changed, {high_walls(chunks, heights, origin)} high walls")
