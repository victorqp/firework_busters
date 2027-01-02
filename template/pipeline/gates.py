"""A way into every place with a fence around it. The map draws the fence of a sports club or a school yard, but not that there
is a gate in it: then nobody can get in. So walk in from the streets, see what stays shut, and where that is a place for
people and no private garden, open the fence where the paving runs through it, or else where it is nearest to a path."""
import math
from itertools import accumulate

import numpy as np
from rasterio import features
from rasterio.transform import from_origin
from shapely import STRtree
from shapely.geometry import LineString, MultiPoint, Point, Polygon

CELL = .5
WAYS = ("footway", "parking", "cycleway", "brickroad", "asphalt", "busway")


def corners(flat):
    return [(x / 100, y / 100) for x, y in zip(accumulate(flat[::2]), accumulate(flat[1::2]))]


def steps(points):
    p = [(round(x * 100), round(y * 100)) for x, y in points]
    return [v for (x, y), (u, w) in zip(p, [(0, 0)] + p[:-1]) for v in (x - u, y - w)]


def gates(chunks, ways, chunk_size):
    """Cuts props "fence" open and adds "gate": [x, y, x, y, height] in cm. Returns what still cannot be reached."""
    at = lambda x, y: f"{int(x // chunk_size)},{int(y // chunk_size)}"
    solid, paved, green, homes, public, water = [], [], [], [], [], []
    for c in chunks.values():
        for b in c["buildings"]:
            shape = MultiPoint([((b["o"][0] + x) / 100, (b["o"][1] + y) / 100) for x, y in zip(b["v"][::3], b["v"][1::3])]).convex_hull
            if shape.geom_type == "Polygon":
                solid.append(shape)
                if b["q"] >= 0 and not b.get("t"):
                    homes.append(shape.centroid)
        for kind, pieces in c["ground"].items():
            role = kind.split(".")[0]
            for rings in pieces:
                rings = [corners(r) for r in rings]
                if len(rings[0]) < 3:
                    continue
                p = Polygon(rings[0], [r for r in rings[1:] if len(r) > 2]).buffer(0)
                if role == "water":
                    water.append(p)
                elif role in WAYS or role == "paving":
                    paved.append(p)
                    if role in WAYS and p.area > 15:
                        public.append(p.representative_point())
        for name in ("pitch", "toy", "play"):
            public += [Point(t[0] / 100, t[1] / 100) for t in c["props"].get(name, [])]
        for w in c["props"].get("wall", []):
            r = corners(w[0][0])
            if len(r) > 2:
                solid.append(Polygon(r).buffer(0))
        for s in c["props"].get("shrub", []):
            if s[0] == "hedge" and s[1] > 60 and len(s[2][0]) > 5:
                solid.append(Polygon(corners(s[2][0])).buffer(0))
    lines = []
    for kind, _, _, flat in ways:
        if kind in ("car", "foot", "bike"):
            p = corners(flat)
            if len(p) > 1:
                lines.append((kind, LineString(p)))
    hard, paths = STRtree(paved), STRtree([l for _, l in lines])
    xs, ys = zip(*[map(int, k.split(",")) for k in chunks])
    x0, y1 = min(xs) * chunk_size, (max(ys) + 1) * chunk_size
    size = (int((y1 - min(ys) * chunk_size) / CELL), int(((max(xs) + 1) * chunk_size - x0) / CELL))
    grid = from_origin(x0, y1, CELL, CELL)
    cell = lambda x, y: (min(max(int((y1 - y) / CELL), 0), size[0] - 1), min(max(int((x - x0) / CELL), 0), size[1] - 1))
    fixed = features.rasterize([(g, 1) for g in solid + water if not g.is_empty], size, transform=grid, all_touched=True, dtype="uint8")
    # Where a path crosses a fence there is an opening already.
    passes = features.rasterize([(l.buffer(1.3), 1) for _, l in lines], size, transform=grid, dtype="uint8")
    opened, left = 0, []
    # A short stretch of fence of its own, across a paved way and with fence on both sides of it, is a gate on the map.
    every = [(c, f, corners(f[1])) for c in chunks.values() for f in c["props"].get("fence", [])]
    ends = STRtree([LineString(p) for _, _, p in every if len(p) > 1] or [Point(1e9, 1e9)])
    found = []
    for c, f, p in every:
        if f[0] != "hek" or len(p) != 2 or not 1.5 < math.dist(*p) < 9:
            continue
        (ax, ay), (bx, by) = p
        long = math.dist(*p)
        nx, ny = -(by - ay) / long, (bx - ax) / long
        spots = [(ax + (bx - ax) * t + nx * s, ay + (by - ay) * t + ny * s) for t in (.2, .5, .8) for s in (-1.5, 1.5, -4, 4)]
        if all(len(hard.query(Point(q), predicate="within")) for q in spots) and all(len(ends.query(Point(q), predicate="dwithin", distance=.3)) > 1 for q in p):
            found.append((c, f, LineString(p)))
    for c, f, line in found:
        # A row of such stretches is a railing that goes round a bend.
        if sum(line.distance(other) < 6 for _, _, other in found) > 1:
            continue
        c["props"]["fence"].remove(f)
        c["props"].setdefault("gate", []).append([round(v * 100) for q in line.coords for v in q] + [f[2]])
        opened += 1
    for _ in range(4):
        fences = [(c, f, corners(f[1])) for c in chunks.values() for f in c["props"].get("fence", []) if f[2] > 60]
        shut = features.rasterize([(LineString(p).buffer(.3), 1) for _, _, p in fences if len(p) > 1], size, transform=grid, all_touched=True, dtype="uint8") if fences else np.zeros(size, "uint8")
        free = ((fixed == 0) & ((shut == 0) | (passes == 1))).astype("uint8")
        parts = [(Polygon(g["coordinates"][0], g["coordinates"][1:]), 1) for g, v in features.shapes(free, mask=free == 1, transform=grid, connectivity=4)]
        parts = [p for p, _ in parts if p.area > 25]
        label = features.rasterize([(p, k + 1) for k, p in enumerate(parts)], size, transform=grid, dtype="int32")
        street = max(range(len(parts)), key=lambda k: parts[k].area) + 1
        meant = {int(label[cell(p.x, p.y)]) for p in public} - {0, street}
        houses = STRtree(homes or [Point(1e9, 1e9)])
        todo = {k for k in meant if parts[k - 1].area > 60 and len(houses.query(parts[k - 1], predicate="dwithin", distance=5)) < 2}
        best = {}
        for c, f, p in fences:
            if f[0] != "hek":
                continue
            run = None
            for (ax, ay), (bx, by) in zip(p, p[1:]):
                long = math.hypot(bx - ax, by - ay)
                if long < .8:
                    continue
                ux, uy, n = (bx - ax) / long, (by - ay) / long, max(1, int(long / .5))
                for i in range(n):
                    d = (i + .5) * long / n
                    x, y = ax + ux * d, ay + uy * d
                    sides = [(x - uy * s, y + ux * s) for s in (1.4, -1.4)]
                    seen = [int(label[cell(*q)]) for q in sides]
                    inner = next((v for v in seen if v in todo), None)
                    if inner is None or seen[0] == seen[1] or 0 in seen:
                        run = None
                        continue
                    other = seen[1] if seen[0] == inner else seen[0]
                    both = all(len(hard.query(Point(q), predicate="within")) for q in sides)
                    k = paths.nearest(Point(x, y))
                    off = lines[k][1].distance(Point(x, y)) if k is not None else 99
                    # Through the paving is best, in the middle of it; a stretch of fence of its own there is the gate itself.
                    own = both and len(p) == 2 and 1.2 < long < 9
                    score = (0 if other == street else 60) + (0 if both else 40) + min(off, 50) + (-25 if own else 0) + abs(d - long / 2) * .05
                    if d > .9 and long - d > .9 and (inner not in best or score < best[inner][0]):
                        best[inner] = (score, c, f, p, (ax, ay), (ux, uy), long, d, own)
        if not best:
            break
        for score, c, f, p, a, u, long, d, own in best.values():
            if f not in c["props"]["fence"]:
                continue
            half = long / 2 if own else min(1.8, d, long - d)
            mid = long / 2 if own else d
            s, e = [(a[0] + u[0] * v, a[1] + u[1] * v) for v in (mid - half, mid + half)]
            i = next(k for k, (q, r) in enumerate(zip(p, p[1:])) if q == a and abs(math.dist(q, r) - long) < 1e-6)
            c["props"]["fence"].remove(f)
            for piece in (p[:i + 1] + [s], [e] + p[i + 1:]):
                if sum(math.dist(q, r) for q, r in zip(piece, piece[1:])) > .3:
                    c["props"]["fence"].append([f[0], steps(piece), f[2]])
            box = chunks.get(at(*s), c)
            box["props"].setdefault("gate", []).append([*(round(v * 100) for v in (*s, *e)), f[2]])
            opened += 1
        left = [parts[k - 1].representative_point().coords[0] for k in todo if k not in best]
    print(f"gates in fences: {opened}; still shut: {len(left)} {[(round(x), round(y)) for x, y in left[:8]]}")
    return left
