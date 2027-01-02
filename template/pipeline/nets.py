"""Nets that keep the ball in. The national map only knows the low fence around a pitch; the laser scan sees the net above it as a level
line of four to seven metres, where the crown of a tree goes up and down. Prop "net" is [line, height in cm]."""
import json
import math

import numpy as np
from shapely import STRtree
from shapely.geometry import Point, shape

from relief import NONE

STEP = .5


def _runs(high):
    """Stretches with one height between 3.6 and 7.5 metres: [first, last, height]. A net is thin, so now and then the scan misses it and
    sees the fence below; but nothing there is higher than the net."""
    n, out, s = len(high), [], 0
    while s < n:
        if not 3.6 <= high[s] <= 7.5:
            s += 1
            continue
        level, e, k, hits = high[s], s, s + 1, [high[s]]
        while k < n and (k - e) * STEP <= 7 and not high[k] > level + .6:
            if abs(high[k] - level) <= .45:
                hits.append(high[k])
                level, e = float(np.median(hits)), k
            k += 1
        if (e - s) * STEP >= 8 and len(hits) * STEP > .3 * (e - s) * STEP and np.std(hits) < .3:
            out.append((s, e, level))
            s = e + 1
        else:
            s += 1
    return out


def nets(chunks, raw, heights, origin, key, noted=()):
    """`noted` are nets that were put up after the laser scan and noted from photos: [line of x and y, height in cm]."""
    for c in chunks.values():
        c["props"].pop("net", None)
    for line, high in noted:
        flat, px, py = [], 0, 0
        for x, y in zip(line[::2], line[1::2]):
            x, y = round((x - origin[0]) * 100), round((y - origin[1]) * 100)
            flat += [x - px, y - py]
            px, py = x, y
        k = key(line[0], line[1])
        if k in chunks:
            chunks[k]["props"].setdefault("net", []).append([flat, high])
    pitches = []
    for c in chunks.values():
        for p in c["props"].get("pitch", []):
            if p[5] in ("soccer", "field_hockey", "hockey", "korfball", "baseball", "softball", "rugby", "multi", "soccer;field_hockey"):
                pitches.append(Point(p[0] / 100 + origin[0], p[1] / 100 + origin[1]).buffer(math.hypot(p[3], p[4]) / 200 + 14))
    if not pitches or not heights:
        print("nets along pitches: 0 m")
        return
    tree, metres = STRtree(pitches), 0
    for f in json.loads((raw / "bgt_scheiding_lijn.json").read_text()):
        kind = f["properties"].get("plus_type") or f["properties"].get("type")
        g = shape(f["geometry"])
        if kind not in ("hek", "draadraster"):
            continue
        for line in getattr(g, "geoms", [g]):
            if line.length < 8 or not len(tree.query(line, predicate="intersects")):
                continue
            high = []
            for d in np.arange(0, line.length, STEP):
                p = line.interpolate(d)
                i, j = int((heights.y1 - p.y) * 2), int((p.x - heights.x0) * 2)
                t = heights.dsm[max(0, i - 1):i + 2, max(0, j - 1):j + 2]
                b = heights.dtm[max(0, i // 2 - 3):i // 2 + 4, max(0, j // 2 - 3):j // 2 + 4]
                t, b = t[t != NONE], b[b != NONE]
                high.append((float(t.max()) - float(np.median(b))) / 100 if len(t) and len(b) else 0.)
            for s, e, level in _runs(high):
                steps = [s * STEP] + [d for d in (line.project(Point(q)) for q in line.coords) if s * STEP < d < e * STEP] + [e * STEP]
                pts = [line.interpolate(d) for d in steps]
                k = key(pts[0].x, pts[0].y)
                if k not in chunks or not len(tree.query(pts[len(pts) // 2], predicate="within")):
                    continue
                flat, px, py = [], 0, 0
                for p in pts:
                    x, y = round((p.x - origin[0]) * 100), round((p.y - origin[1]) * 100)
                    flat += [x - px, y - py]
                    px, py = x, y
                chunks[k]["props"].setdefault("net", []).append([flat, round(level * 100)])
                metres += (e - s) * STEP
    print(f"nets along pitches: {metres:.0f} m")
