"""Sports grounds: OpenStreetMap knows where a pitch lies and for which sport, the aerial photo what it is covered with."""
import io
import json
import math
from itertools import accumulate

import numpy as np
from PIL import Image
from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon

from facades import fetch
from roofs import WMS

LINED = ("soccer", "tennis", "basketball")


def colour(ring):
    """The usual colour inside an outline in the national aerial photo, as #rrggbb."""
    shape = Polygon(ring)
    x0, y0, x1, y1 = shape.bounds
    w, h = max(8, min(900, round((x1 - x0) * 4))), max(8, min(900, round((y1 - y0) * 4)))
    img = np.asarray(Image.open(io.BytesIO(fetch(f"{WMS.replace('width=1000&height=1000', f'width={w}&height={h}')}{x0},{y0},{x1},{y1}"))).convert("RGB"), float)
    from PIL import ImageDraw
    mask = Image.new("1", (w, h))
    ImageDraw.Draw(mask).polygon([((x - x0) / (x1 - x0) * w, (y1 - y) / (y1 - y0) * h) for x, y in shape.buffer(-1).exterior.coords] if not shape.buffer(-1).is_empty else [(0, 0), (w, 0), (w, h)], fill=1)
    pixels = img[np.asarray(mask)]
    # The photo is taken from high up through haze; on the ground colours are a little lighter.
    return "#" + "".join(f"{int(min(235, v * 1.12 + 6)):02x}" for v in np.median(pixels if len(pixels) else img.reshape(-1, 3), 0))


def hard(chunks):
    """Every piece of the map that is not grass: what has no piece at all is grass. In the map each corner is a step from
    the one before, and a piece can lie in the chunk next door."""
    found = []
    for c in chunks.values():
        for kind, pieces in c["ground"].items():
            if kind.split(".")[0] != "grass":
                for rings in pieces:
                    rings = [list(zip(accumulate(r[::2]), accumulate(r[1::2]))) for r in rings]
                    found.append(Polygon(rings[0], [r for r in rings[1:] if len(r) > 2]).buffer(0))
    return STRtree(found)


def natural(tone, surface):
    """Real grass is as red as it is green in the photo; artificial turf is clearly green."""
    r, g, b = (int(tone[i:i + 2], 16) for i in (1, 3, 5))
    return surface == "grass" and g - r < 12 or not surface and g - r < 12 and g > b * 1.15 and r < 200


def pitches(chunks, origin, elements, transform, raw, key, inside):
    """Adds props "pitch": [x, y, degrees of the long side, length, width (all cm), sport, colour]; without a colour the
    grass of the map stays."""
    cache = raw / "pitches.json"
    known = json.loads(cache.read_text()) if cache.exists() else {}
    for c in chunks.values():
        c["props"].pop("pitch", None)
    seen, found = set(), []
    for e in elements:
        tags, ring = e.get("tags") or {}, e.get("geometry") or []
        if tags.get("leisure") != "pitch" or len(ring) < 5 or e["id"] in seen:
            continue
        seen.add(e["id"])
        points = [transform(p["lon"], p["lat"]) for p in ring]
        shape = Polygon(points).buffer(0)
        box = shape.minimum_rotated_rectangle
        # A table for table tennis is furniture, and what is not a rectangle has lines nobody can guess.
        if shape.area < 60 or box.geom_type != "Polygon" or shape.area < .82 * box.area or not inside(shape.centroid):
            continue
        q = list(box.exterior.coords)
        a, b = LineString(q[:2]).length, LineString(q[1:3]).length
        (ax, ay), (bx, by) = (q[0], q[1]) if a >= b else (q[1], q[2])
        found.append([str(e["id"]), box.centroid, math.degrees(math.atan2(by - ay, bx - ax)) % 180, max(a, b), min(a, b), (tags.get("sport") or "").split(";")[0], points, tags.get("surface") or ""])
    # Two tennis courts side by side make a square; they lie like the other courts of the club.
    sure = [f for f in found if f[5] == "tennis" and abs(f[3] / f[4] - 1) > .2]
    for f in found:
        if f[5] == "tennis":
            courts = [s for s in sure if s is not f and s[1].distance(f[1]) < 160]
            # The long side of a court is some 36 m with the space behind it; `degrees` becomes the direction of play.
            if abs(f[3] / f[4] - 1) <= .2 and courts:
                s = min(courts, key=lambda s: s[1].distance(f[1]))
                play = (s[2] + (90 if abs(s[4] - 36) < abs(s[3] - 36) else 0)) % 180
                if abs((play - f[2] + 90) % 180 - 90) > 45:
                    f[2], f[3], f[4] = (f[2] + 90) % 180, f[4], f[3]
            elif abs(f[4] - 36) < abs(f[3] - 36):
                f[2], f[3], f[4] = (f[2] + 90) % 180, f[4], f[3]
    other = hard(chunks)
    for i, at, deg, long, wide, sport, points, surface in found:
        if i not in known:
            known[i] = colour(points)
        k = key(at.x, at.y)
        if k in chunks:
            x, y = round((at.x - origin[0]) * 100), round((at.y - origin[1]) * 100)
            # No colour: the grass of the map stays, with only the lines and goals on it.
            tone = "" if natural(known[i], surface) and not len(other.query(Point(x, y), predicate="within")) else known[i]
            if tone or sport in LINED:
                chunks[k]["props"].setdefault("pitch", []).append([x, y, round(deg, 1), round(long * 100), round(wide * 100), sport if sport in LINED else "", tone])
    # The pitch brings its own goals or baskets, so those of the city's register would stand there twice. And what the register
    # only calls "something to play with" is, on a pitch, its goal or basket and no swing.
    own = {"soccer": "goal", "basketball": "basket"}
    grounds = [(Polygon(f[6]).buffer(3), own.get(f[5]) if f[3] > (20 if f[5] == "soccer" else 12) else None) for f in found]
    for c in chunks.values():
        for name in ("toy", "play"):
            if name in c["props"]:
                c["props"][name] = [t for t in c["props"][name] if not any((name == "play" or t[-1] == thing) and g.contains(Point(t[0] / 100 + origin[0], t[1] / 100 + origin[1])) for g, thing in grounds)]
    cache.write_text(json.dumps(known))
    print(f"sports grounds: {len(found)}")
    return len(found)
