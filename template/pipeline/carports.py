"""Carports between garages. The register of buildings knows the garages but not the roof that hangs between two of them, and
on the map there is only a hole in the row. The national laser scan does see it: level, at two to three metres, from one
garage to the next. At its back a fence with a gate closes the garden. What is below such a roof only a photo can tell, so
this is done for the garages that have been seen in one: `garages` in the looks of a region."""
import json
import math
from pathlib import Path

import numpy as np
from shapely import STRtree, make_valid
from shapely.geometry import MultiPoint, Point, shape

from relief import NONE

LOW, HIGH = 2.1, 3.3


def seen(cfg):
    """The garages of a region that were seen in a photo."""
    path = Path(__file__).resolve().parents[2] / "regions" / f"{cfg['id']}.looks.json"
    return json.loads(path.read_text()).get("garages", {}) if path.exists() else {}


def boxes(chunks, origin):
    """Every outbuilding with upright walls as a rectangle: id, corners, height in metres."""
    found = []
    for c in chunks.values():
        for b in c["buildings"]:
            if b["q"] >= 0:
                continue
            p = [((b["o"][0] + x) / 100 + origin[0], (b["o"][1] + y) / 100 + origin[1]) for x, y in zip(b["v"][::3], b["v"][1::3])]
            box, top = MultiPoint(p).minimum_rotated_rectangle, max(b["v"][2::3]) / 100
            if box.geom_type == "Polygon" and 11 < box.area < 60 and 2.2 < top < 3.8:
                found.append((b["id"], box, top, p))
    return found


def carports(chunks, origin, raw, heights, key, garages):
    """Adds props "carport": [x, y (middle of the back), degrees outward, width, depth, height behind, height in front] and
    "garage": [x, y, degrees outward, width, height], all in cm. `garages` has the garages that
    were seen in a photo, with the left edges of their doors in metres from the left end of the front, or null for one door in the middle."""
    for c in chunks.values():
        c["props"].pop("carport", None)
        c["props"].pop("garage", None)
    if not garages:
        return
    roads = [make_valid(shape(f["geometry"])) for f in json.loads((raw / "bgt_wegdeel.json").read_text())]
    street, sheds = STRtree(roads), [s for s in boxes(chunks, origin) if s[0] in garages]
    tree, spans = STRtree([s[1] for s in sheds] or [Point(0, 0)]), []

    def high(x, y):
        i, j = int((heights.y1 - y) * 2), int((x - heights.x0) * 2)
        if not (0 <= i < heights.dsm.shape[0] and 0 <= j < heights.dsm.shape[1]) or heights.dsm[i, j] == NONE:
            return float("nan")
        g = heights.dtm[max(0, i // 2 - 4):i // 2 + 5, max(0, j // 2 - 4):j // 2 + 5]
        g = g[g != NONE]
        return (float(heights.dsm[i, j]) - float(np.median(g))) / 100 if len(g) else float("nan")

    for i, (_, a, *_) in enumerate(sheds):
        ring = list(a.exterior.coords)
        for (px, py), (qx, qy) in zip(ring, ring[1:]):
            long = math.hypot(qx - px, qy - py)
            ux, uy = (qx - px) / long, (qy - py) / long
            nx, ny = (uy, -ux) if a.centroid.x * uy - a.centroid.y * ux < px * uy - py * ux else (-uy, ux)
            if ux * -ny + uy * nx < 0:  # from left to right for who stands in front
                ux, uy = -ux, -uy
            at = lambda s: ([(x - px) * ux + (y - py) * uy for x, y in s.exterior.coords], [(x - px) * nx + (y - py) * ny for x, y in s.exterior.coords])
            right = max(at(a)[0])
            for j in tree.query(a.buffer(8), predicate="intersects"):
                u, v = at(sheds[j][1])
                # The next one to the right, in line with this one.
                if j == i or not 2.2 < min(u) - right < 7.5 or abs(max(v)) > .6 or max(v) - min(v) < 2 or sum(abs(w - max(v)) < .35 for w in v[:4]) != 2:
                    continue
                wide, spot = min(u) - right, lambda s, t: (px + ux * s + nx * t, py + uy * s + ny * t)
                out = Point(spot(right + wide / 2, 1.5))
                middle = Point(spot(right + wide / 2, -1))
                if not len(street.query(out, predicate="dwithin", distance=4)) or len(street.query(middle, predicate="within")) or len(tree.query(middle, predicate="within")):
                    continue
                steps = np.arange(2.5, -6.5, -.25)
                line = []
                for t in steps:
                    row = np.array([high(*spot(right + s, t)) for s in np.linspace(.7, wide - .7, 7)])
                    line.append(float(np.median(row)) if np.isfinite(row).all() and ((row > LOW) & (row < HIGH)).mean() > .7 else 9 if np.nanmax(row) >= HIGH and np.nanmedian(row) >= LOW else 0)
                start = next((k for k, h in enumerate(line) if LOW < h < HIGH), None)
                if start is None or steps[start] < -.8:
                    continue
                end = start
                while end + 1 < len(line) and LOW < line[end + 1] < HIGH and abs(line[end + 1] - line[end]) < .15:
                    end += 1
                # Under a tree the laser does not see where the roof ends.
                hidden = end + 1 < len(line) and line[end + 1] >= LOW
                depth = float(steps[start] - steps[end]) + .25
                if depth < 1.5:
                    continue
                spans.append([spot(right + wide / 2, 0), (nx, ny), wide, float(steps[start]) + .125, depth, hidden, line[start], line[end]])
    known = [s[4] for s in spans if not s[5]]
    usual = float(np.median(known)) if known else 4
    for (x, y), (nx, ny), wide, edge, depth, hidden, front, back in spans:
        depth = usual if hidden or depth > usual * 1.6 else depth
        bx, by = x + nx * (edge - depth), y + ny * (edge - depth)
        if key(x, y) in chunks:
            chunks[key(x, y)]["props"].setdefault("carport", []).append([round((bx - origin[0]) * 100), round((by - origin[1]) * 100), round(math.degrees(math.atan2(ny, nx)), 1), round(wide * 100), round(depth * 100), round(min(back, front) * 100), round(front * 100)])
    count = 0
    for i, box, top, corners in sheds:
        near = min(spans, key=lambda s: math.dist(s[0], (box.centroid.x, box.centroid.y)), default=None)
        if not near:
            continue
        nx, ny = near[1]
        ux, uy = -ny, nx  # from left to right for who stands in front
        line = max(x * nx + y * ny for x, y in corners)
        along = [x * ux + y * uy for x, y in corners if x * nx + y * ny > line - .4]
        left, wide = min(along), max(along) - min(along)
        for door in garages[i] or [(wide - 2.5) / 2]:
            u = left + door + 1.25
            x, y = ux * u + nx * line, uy * u + ny * line
            if key(x, y) in chunks:
                count += 1
                chunks[key(x, y)]["props"].setdefault("garage", []).append([round((x - origin[0]) * 100), round((y - origin[1]) * 100), round(math.degrees(math.atan2(ny, nx)), 1), 250, round(min(2.15, top - .5) * 100)])
    print(f"carports: {len(spans)}, garage doors: {count}")
