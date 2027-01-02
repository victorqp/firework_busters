"""Back gardens: the fences around them, the gates in those, and the roofs of carports, verandas and sheds that no register has.

The land register knows where every garden ends, and the national laser scan how high what stands there is. A fence is thin
and as high as a person; a tree, a shed or a house beside it is higher, and where nothing was seen there is nothing. So
only what was measured is drawn. In the fence along an alley or a street there is a gate, and it stands open."""
import io
import math
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image
from rasterio import features
from rasterio.transform import from_origin
from shapely import STRtree, make_valid
from shapely.geometry import LineString, MultiLineString, Point, Polygon, shape
from shapely.ops import linemerge, unary_union

from carports import seen
from facades import fetch
from relief import NONE, spread
from roofs import WMS as COLOUR

STEP = .5
SIZE = 250
# Near infrared, in which everything that grows lights up.
WMS = COLOUR.replace("luchtfotorgb", "luchtfotocir").replace("Actueel_orthoHR", "Actueel_ortho25IR")


class Gardens:
    def flat_roofs(self, homes):
        """Level patches at two to three and a half metres beside a building: leaves are rough, a roof is smooth. Adds props
        "canopy": [outline, cm]. Returns the outlines."""
        h = self.heights
        top = h.dsm.astype(np.float32)
        known = top != NONE
        rows, cols = top.shape
        low = np.repeat(np.repeat(h.dtm, 2, 0), 2, 1)[:rows, :cols].astype(np.float32)
        # The ground next to houses is often unknown; take the middle of what is known nearby.
        ground = np.where(low != NONE, low, 0)
        small = spread(ground[::2, ::2], (low != NONE)[::2, ::2], 6)
        ground = np.repeat(np.repeat(small, 2, 0), 2, 1)[:rows, :cols]
        above = np.where(known & ~np.isnan(ground), top - ground, 0)
        # Compare every cell with its neighbours.
        shifts = [np.roll(above, s, a) for s, a in ((1, 0), (-1, 0), (1, 1), (-1, 1))]
        near = sum((np.abs(above - s) < 14).astype(np.uint8) for s in shifts)
        level = (above > 185) & (above < 390) & (near >= 3)
        grid = from_origin(h.x0, h.y1, .5, .5)
        built = features.rasterize([(g.buffer(.15), 1) for g in self.footprints.values() if g.area > 1], level.shape, transform=grid, all_touched=True, dtype="uint8")
        level &= built == 0
        houses, found = STRtree(list(self.footprints.values())), []
        dwellings = STRtree([self.footprints[b["id"]] for c in self.chunks.values() for b in c["buildings"] if b["q"] >= 0 and not b.get("t")] or [Point(0, 0)])
        public = [make_valid(shape(f["geometry"])) for f in self.load("bgt_wegdeel")]
        streets = STRtree(public or [Point(0, 0)])
        # Between garages that were seen in a photo the carports are drawn as they look there, see carports.py.
        known_ones = [self.footprints[i] for i in seen(self.cfg) if i in self.footprints]
        self.garages = unary_union(known_ones).buffer(3.2).buffer(-.5) if known_ones else Polygon()
        shapes_ = list(self.footprints.values())
        for g, _ in features.shapes(level.astype("uint8"), mask=level, transform=grid, connectivity=4):
            p = Polygon(g["coordinates"][0]).buffer(-.3).buffer(.3)
            for part in getattr(p, "geoms", [p]):
                if part.is_empty or not 5 < part.area < 200 or not len(dwellings.query(part, predicate="dwithin", distance=9)):
                    continue
                box = part.minimum_rotated_rectangle
                beside = houses.query(part, predicate="dwithin", distance=1)
                if box.geom_type != "Polygon" or part.area < .5 * box.area:
                    continue
                if sum(public[i].intersection(part).area for i in streets.query(part, predicate="intersects")) > .5 * part.area:
                    continue  # over a street: a bridge, a bus shelter or a lorry
                a, b = (math.dist(box.exterior.coords[k], box.exterior.coords[k + 1]) for k in (0, 1))
                # A hedge that is kept flat is narrow and stands free.
                if min(a, b) < (1.5 if len(beside) else 2.3) or part.area / max(a, b) < 1.4:
                    continue
                # Up against the walls beside it, but not into them.
                plan = box if part.area >= .68 * box.area else part.simplify(.7)  # around a corner, or beside a slanting wall
                out = plan.buffer(.45, join_style="mitre")
                out = out.difference(unary_union([shapes_[k].buffer(.02) for k in beside])) if len(beside) else out
                out = max(getattr(out, "geoms", [out]), key=lambda q: q.area)
                out = Polygon(out.exterior) if out.geom_type == "Polygon" else out
                if out.geom_type != "Polygon" or not self.inside.contains(out.centroid) or self.garages.contains(out.centroid):
                    continue
                x, y = part.centroid.coords[0]
                i, j = int((h.y1 - y) * 2), int((x - h.x0) * 2)
                tall = float(np.median(above[i - 2:i + 3, j - 2:j + 3]))
                if not 185 < tall < 390:
                    continue
                c = out.centroid
                self.chunks[self.key(c.x, c.y)]["props"]["canopy"].append([self.flat(out.simplify(.1).exterior.coords[:-1]), round(tall)])
                found.append(out)
        return found

    def gardens(self):
        """Adds props "fence" of the kinds "schutting" (boards) and "haag" (green), and "gate"."""
        rows = self.load("parcels")
        if not rows or not self.heights:
            return
        h, parcels = self.heights, [make_valid(shape(f["geometry"])) for f in rows]
        tree, owners = STRtree(parcels), {}
        for c in self.chunks.values():
            for b in c["buildings"]:
                if b["q"] >= 0 and not b.get("t") and self.footprints[b["id"]].area > 20:
                    for k in tree.query(self.footprints[b["id"]].representative_point(), predicate="within"):
                        owners.setdefault(int(k), []).append(b)
        # A block of flats shares its ground; that is no garden.
        owners = {k: v for k, v in owners.items() if len(v) < 3 and parcels[k].area < 2500 and not any(len(str(b["n"]).split("-")) > 1 for b in v)}
        roofs = self.flat_roofs(STRtree([parcels[k] for k in owners] or [Point(0, 0)]))
        cover, solid = STRtree(roofs or [Point(0, 0)]), STRtree(list(self.footprints.values()))
        # What the national map has of walls, fences and hedges is there already.
        drawn = [make_valid(shape(f["geometry"])) for n in ("bgt_scheiding_lijn", "bgt_scheiding_vlak") for f in self.load(n)]
        drawn = STRtree(drawn or [Point(0, 0)])
        self.ways_to_keep()
        lines = self._crossing  # no fence across or right along a path
        water = STRtree([w for w in self.wide if not w.is_empty] or [Point(0, 0)])
        paved = [make_valid(shape(f["geometry"])) for f in self.load("bgt_wegdeel")]
        walk = STRtree(paved)

        def height(x, y):
            i, j = int((h.y1 - y) * 2), int((x - h.x0) * 2)
            t = h.dsm[max(0, i - 1):i + 2, max(0, j - 1):j + 2]
            g = h.dtm[max(0, i // 2 - 4):i // 2 + 5, max(0, j // 2 - 4):j // 2 + 5]
            t, g = t[t != NONE], g[g != NONE]
            return (float(t.max()) - float(np.median(g))) / 100 if len(t) and len(g) else math.nan

        done, made, gates, metres, iron = set(), [], 0, 0, 0
        for k, homes in owners.items():
            ring = parcels[k].exterior if parcels[k].geom_type == "Polygon" else max(getattr(parcels[k], "geoms", [parcels[k]]), key=lambda g: g.area).exterior
            pts = list(ring.simplify(.12).coords)
            open_to = []  # stretches of fence along public ground: where the gate can be
            for a, b in zip(pts, pts[1:]):
                long = math.dist(a, b)
                if long < .6:
                    continue
                mid = (round((a[0] + b[0]) * 2), round((a[1] + b[1]) * 2), round(long))
                if any((mid[0] + i, mid[1] + j, mid[2] + m) in done for i in (-1, 0, 1) for j in (-1, 0, 1) for m in (-1, 0, 1)):
                    continue
                done.add(mid)
                n = max(1, round(long / STEP))
                ux, uy = (b[0] - a[0]) / long, (b[1] - a[1]) / long
                state, tops = [], []
                for s in range(n):
                    d = (s + .5) * long / n
                    p = Point(a[0] + ux * d, a[1] + uy * d)
                    if len(solid.query(p, predicate="dwithin", distance=.3)) or len(drawn.query(p, predicate="dwithin", distance=.5)) or len(water.query(p, predicate="within")) or self.garages.contains(p) or len(lines.query(p, predicate="dwithin", distance=1.1)):
                        state.append("x")  # a wall stands there
                        continue
                    if len(cover.query(p, predicate="within")):
                        state.append("r")
                        continue
                    t = height(p.x, p.y)
                    state.append("?" if t != t or t > 2.6 else "f" if t >= 1.15 else "o")
                    if state[-1] == "f":
                        tops.append(t)
                iron += self._iron(homes, a, b, state, solid, drawn, [int(q) for q in tree.query(Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), predicate="dwithin", distance=.2) if int(q) != k], owners)
                fence, free = state.count("f"), state.count("o")
                if fence < 2 and not (state.count("r") and fence + free == 0):
                    continue
                if fence < free * .6:
                    continue
                tall = min(2.1, max(1.4, float(np.median(tops)) if tops else 1.8))
                # Under a tree or a roof the fence goes on; where the ground was seen there is none, unless for less than a metre.
                keep = [q in "fr?" for q in state]
                for s in range(1, n - 1):
                    if not keep[s] and state[s] == "o" and keep[s - 1] and keep[s + 1]:
                        keep[s] = True
                neighbour = [int(q) for q in tree.query(Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), predicate="dwithin", distance=.2) if int(q) != k]
                public = not neighbour or any(q not in owners for q in neighbour)
                s = 0
                while s < n:
                    if not keep[s]:
                        s += 1
                        continue
                    e = s
                    while e + 1 < n and keep[e + 1]:
                        e += 1
                    if (e - s + 1) * long / n >= .9 and any(q in "fr" for q in state[s:e + 1]):
                        p, q = s * long / n, (e + 1) * long / n
                        line = ((a[0] + ux * p, a[1] + uy * p), (a[0] + ux * q, a[1] + uy * q))
                        roofed = state[s:e + 1].count("r") > .5 * (e - s + 1)
                        if public:
                            open_to.append([line, tall, roofed])
                        else:
                            self._board(line, tall, made)
                            metres += q - p
                    s = e + 1
            if not open_to:
                continue
            # One gate per garden: under the roof of a carport, or else where a path comes closest.
            def worth(item):
                (p, q), _, roofed = item
                m = Point((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
                path = len(walk.query(m, predicate="dwithin", distance=2.5))
                behind = min((-(m.x - f[0][0]) * f[1][0] - (m.y - f[0][1]) * f[1][1] for f in fronts), default=0) if fronts else 0
                return (2 if roofed else 0) + (1.5 if path else 0) + (1 if behind > 3 else 0) + min(math.dist(p, q), 4) / 8

            fronts = []
            for b in homes:
                f = self.footprints[b["id"]].centroid
                fronts.append(((f.x, f.y), self._outward(b)))
            best = max(open_to, key=worth)
            for item in open_to:
                (p, q), tall, roofed = item
                size = math.dist(p, q)
                ux, uy = (q[0] - p[0]) / size, (q[1] - p[1]) / size
                if roofed:
                    # The fence stands at the back of the carport, with the gate in it.
                    r = [roofs[i] for i in cover.query(Point((p[0] + q[0]) / 2, (p[1] + q[1]) / 2), predicate="within")]
                    c = parcels[k].centroid
                    side = 1 if (c.x - p[0]) * -uy + (c.y - p[1]) * ux > 0 else -1
                    deep = max(((x - p[0]) * -uy + (y - p[1]) * ux) * side for x, y in r[0].exterior.coords) if r else 0
                    off = min(max(deep - .25, 0), 6) * side
                    p, q = (p[0] - uy * off, p[1] + ux * off), (q[0] - uy * off, q[1] + ux * off)
                if item is best and size > 1.5:
                    wide = min(1.1, size - .3)
                    s = .15
                    g0, g1 = (p[0] + ux * s, p[1] + uy * s), (p[0] + ux * (s + wide), p[1] + uy * (s + wide))
                    x, y = g0
                    if self.key(x, y) in self.chunks:
                        self.chunks[self.key(x, y)]["props"]["gate"].append([*self.cm(*g0), *self.cm(*g1), round(tall * 100), "wood"])
                        gates += 1
                    self._board((p, g0), tall, made)
                    self._board((g1, q), tall, made)
                else:
                    self._board((p, q), tall, made)
                metres += size
        green = self._growing(made)
        for (line, tall), hedge in zip(made, green):
            x, y = line[0]
            self.chunks[self.key(x, y)]["props"]["fence"].append(["haag" if hedge else "schutting", self.flat(line), round(tall * 100)])
        print(f"gardens: {len(owners)}, {sum(green)} of {len(made)} pieces are hedges or overgrown, {metres / 1000:.1f} km of fence, {gates} gates, {iron} of iron bars, {len(roofs)} roofs beside houses and sheds")

    def _iron(self, homes, a, b, state, solid, drawn, neighbour, owners):
        """Between two sheds, or a shed and a fence, along an alley or a street behind the house there is a gap of a metre or so that
        the laser scan looks through: a gate of bars. Nobody leaves the yard open there."""
        if neighbour and all(q in owners for q in neighbour):
            return 0  # between two gardens
        long, n, made, s = math.dist(a, b), len(state), 0, 0
        ux, uy = (b[0] - a[0]) / long, (b[1] - a[1]) / long
        held = lambda p: len(solid.query(Point(p), predicate="dwithin", distance=.7)) or len(drawn.query(Point(p), predicate="dwithin", distance=.7))
        while s < n:
            if state[s] != "o":
                s += 1
                continue
            e = s
            while e + 1 < n and state[e + 1] == "o":
                e += 1
            p, q = s * long / n, (e + 1) * long / n
            at = lambda d: (a[0] + ux * d, a[1] + uy * d)
            m, size = at((p + q) / 2), q - p
            left = state[s - 1] in "xfr" if s else held(a)
            right = state[e + 1] in "xfr" if e + 1 < n else held(b)
            # Not at the front of the house: a drive is open.
            back = all(-(m[0] - f.x) * o[0] - (m[1] - f.y) * o[1] > 2 for h in homes for f, o in [(self.footprints[h["id"]].centroid, self._outward(h))])
            if left and right and back and .7 <= size <= 4.2 and self.inside.contains(Point(m)):
                for g0, g1 in ([(p, q)] if size < 1.8 else [(p, (p + q) / 2), (q, (p + q) / 2)]):
                    x, y = at(g0)
                    if self.key(x, y) in self.chunks:
                        self.chunks[self.key(x, y)]["props"]["gate"].append([*self.cm(x, y), *self.cm(*at(g1)), 185])
                made += 1
            s = e + 1
        return made

    def _outward(self, b):
        """The direction a house looks at the street."""
        face = b["w"][b["d"]][0] if b["d"] >= 0 else []
        p = [(b["v"][i * 3] / 100, b["v"][i * 3 + 1] / 100, b["v"][i * 3 + 2] / 100) for i in face]
        nx = sum((q[1] - r[1]) * (q[2] + r[2]) for q, r in zip(p, p[1:] + p[:1]))
        ny = sum((q[2] - r[2]) * (q[0] + r[0]) for q, r in zip(p, p[1:] + p[:1]))
        n = math.hypot(nx, ny) or 1
        return nx / n, ny / n

    def _board(self, line, tall, made):
        (ax, ay), (bx, by) = line
        if math.dist(*line) < .12 or self.key(ax, ay) not in self.chunks or not self.inside.contains(Point(ax, ay)):
            return
        made.append((line, tall))

    @staticmethod
    def _growing(made):
        """Which of these are a hedge, or grown over with ivy, in the aerial photo."""
        tiles, out = defaultdict(list), [False] * len(made)
        for i, (((ax, ay), (bx, by)), _) in enumerate(made):
            tiles[math.floor((ax + bx) / 2 / SIZE), math.floor((ay + by) / 2 / SIZE)].append(i)

        def look(item):
            (i, j), ids = item
            pad = 15
            x0, y0, n = i * SIZE - pad, j * SIZE - pad, SIZE + 2 * pad
            img = np.asarray(Image.open(io.BytesIO(fetch(f"{WMS}{x0},{y0},{x0 + n},{y0 + n}"))).convert("RGB")).astype(float)
            k, found = img.shape[0] / n, []
            for q in ids:
                (ax, ay), (bx, by) = made[q][0]
                t = np.linspace(.1, .9, max(3, int(math.dist(*made[q][0]) * 2)))
                u, v = ((ax + (bx - ax) * t - x0) * k).astype(int), ((y0 + n - ay - (by - ay) * t) * k).astype(int)
                p = img[np.clip(v, 0, img.shape[0] - 1), np.clip(u, 0, img.shape[1] - 1)]
                if float(((p[:, 0] - p[:, 1]) / (p[:, 0] + p[:, 1] + 8) > .22).mean()) > .6:
                    found.append(q)
            return found
        with ThreadPoolExecutor(4) as pool:
            for part in pool.map(look, tiles.items()):
                for q in part:
                    out[q] = True
        return out


def clear_fronts(chunks):
    """No garden fence before the front of a house: what the laser scan saw there, as high as a person, was a parked car, a
    caravan or a bush. Works on the finished map."""
    homes, where = [], []
    for c in chunks.values():
        for b in c["buildings"]:
            if b["q"] < 0 or b["d"] < 0 or b.get("t"):
                continue
            p = [((b["o"][0] + b["v"][i * 3]) / 100, (b["o"][1] + b["v"][i * 3 + 1]) / 100, b["v"][i * 3 + 2]) for i in b["w"][b["d"]][0]]
            nx = sum((q[1] - r[1]) * (q[2] + r[2]) for q, r in zip(p, p[1:] + p[:1]))
            ny = sum((q[2] + r[2]) * (r[0] - q[0]) for q, r in zip(p, p[1:] + p[:1]))
            n = math.hypot(nx, ny)
            if n < 1e-6:
                continue
            nx, ny = nx / n, ny / n
            every = [((b["o"][0] + x) / 100, (b["o"][1] + y) / 100) for x, y in zip(b["v"][::3], b["v"][1::3])]
            side = [-ny * x + nx * y for x, y in every]
            deep = nx * p[0][0] + ny * p[0][1]
            homes.append((nx, ny, deep, min(side), max(side)))
            where.append(Point(p[0][0], p[0][1]))
    tree, gone = STRtree(where or [Point(0, 0)]), 0

    def before(x, y):
        for k in tree.query(Point(x, y), predicate="dwithin", distance=16):
            nx, ny, deep, lo, hi = homes[k]
            if .25 < nx * x + ny * y - deep < 9 and lo - 1.5 < -ny * x + nx * y < hi + 1.5:
                return True
        return False
    for c in chunks.values():
        keep = []
        for f in c["props"].get("fence", []):
            if f[0] in ("schutting", "haag"):
                x, y = f[1][0] / 100, f[1][1] / 100
                if before(x + f[1][2] / 200, y + f[1][3] / 200):
                    gone += 1
                    continue
            keep.append(f)
        if "fence" in c["props"]:
            c["props"]["fence"] = keep
        if "gate" in c["props"]:
            c["props"]["gate"] = [g for g in c["props"]["gate"] if g[-1] != "wood" or not before((g[0] + g[2]) / 200, (g[1] + g[3]) / 200)]
    print(f"garden fences before the front of a house left out: {gone}")
