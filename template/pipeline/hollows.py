"""Where a house stands back at the ground: a front door below the first floor, an arcade, a street corner cut away.

The register of buildings has the outline as seen from above, the national map the one at the ground. Where the first is larger
than the second while there are more storeys above, the ground floor is hollowed out. There the walls get a real opening, and the
hollow gets walls, a ceiling and a post at a corner that hangs free.
"""
import json
import math

from shapely import STRtree, make_valid
from shapely.geometry import LineString, Point, Polygon, shape
from shapely.ops import unary_union

from facades import ROOT
from fronts import front


def segments(ring):
    c = list(ring.coords)
    return [(a, b) for a, b in zip(c, c[1:]) if math.dist(a, b) > .05]


class Hollows:
    def hollows(self):
        """Gives buildings "i": [[x, y, ... in cm], height in cm, posts [x, y, ...]], and changes their walls."""
        ground = [make_valid(shape(f["geometry"])) for f in self.load("bgt_pand") or [] if not f["properties"].get("relatieve_hoogteligging", 0)]
        self.hollow = {}
        if not ground:
            print("hollows: no outlines at the ground for this region")
            return 0
        low, every = STRtree(ground), [b for c in self.chunks.values() for b in c["buildings"]]
        plans, odd = [], 0
        # Walls that were measured one by one in photos have their own arcades.
        path = ROOT / "regions" / f"{self.cfg['id']}.faces.json"
        measured = {i for i, faces in json.loads(path.read_text()).items() if len(faces) > 1} if path.exists() else set()
        for b in every:
            g = self.footprints[b["id"]]
            # Of old houses the two outlines differ for other reasons: photos there show closed fronts.
            if b["id"] in measured or g.area < 20 or max(b["v"][2::3]) < 420 or 1000 < b["y"] < 1930:
                continue
            near = low.query(g, predicate="intersects")
            base = unary_union([ground[i] for i in near]) if len(near) else None
            if base is None or g.intersection(base).area < g.area * .55:
                odd += 1  # not drawn, or drawn at another level
                continue
            # Two surveys differ by a hand or two along every wall; what is narrower than a doorway is that.
            over = g.difference(base).buffer(-.45, join_style="mitre").buffer(.45, join_style="mitre").intersection(g)
            ways = [self.pass_ways[i].buffer(.4) for i in self.pass_tree.query(over, predicate="dwithin", distance=.5)] if self.pass_ways and not over.is_empty else []
            if ways:  # not where a way goes through or below it, see passages.py
                over = over.difference(unary_union(ways)).buffer(-.45, join_style="mitre").buffer(.45, join_style="mitre")
            floors = b["f"] or 0
            high = min(3.4, max(2.5, max(b["v"][2::3]) / 100 / floors - .35)) if floors > 1 else 2.6
            for h in getattr(over, "geoms", [over]):
                h = h.simplify(.12) if h.geom_type == "Polygon" else h
                if h.geom_type != "Polygon" or h.area < 1.3 or len(h.interiors):
                    continue
                # Rooms above it, or it is a part that was added or taken down between the two surveys.
                if self.above(b, h.representative_point()) < high + 1:
                    continue
                plans.append((b, h, high))
        made, cut = self.carve(plans, every)
        print(f"hollows: {made} below the first floor in {len(self.hollow)} buildings, {cut} walls opened; {odd} buildings not at the ground in the national map")
        return made

    def hollows_seen(self, read):
        """Front doors that stand back less than the surveys show, noted from photos: parts "recess" of a layout, with the depth in cm."""
        every, plans = [b for c in self.chunks.values() for b in c["buildings"]], []
        fronts_, known = read
        for b in every:
            l = known.get(fronts_.get(b["id"]))
            parts = [p for p in l["parts"] if p[0] == "recess"] if l else []
            f = front(b, self.origin) if parts and not b.get("i") and not b.get("k") else None
            if not f:
                continue
            (ax, ay), (cx, cy), _, (nx, ny) = f
            k = math.dist((ax, ay), (cx, cy)) / l["width"]
            ux, uy = (cx - ax) / l["width"], (cy - ay) / l["width"]
            for _, x, _, w, h, deep in parts:
                p, q = (ax + ux * x, ay + uy * x), (ax + ux * (x + w), ay + uy * (x + w))
                d = deep / 100
                plans.append((b, Polygon([p, q, (q[0] - nx * d, q[1] - ny * d), (p[0] - nx * d, p[1] - ny * d)]), h))
        had = {b["id"]: len(b["w"]) for b, _, _ in plans}
        made, cut = self.carve(plans, every)
        for b, _, _ in {id(p[0]): p for p in plans}.values():
            b["e"] += [1] * (len(b["w"]) - had[b["id"]])
        print(f"hollows noted from photos: {made}")
        return made

    def carve(self, plans, every):
        ox, oy = self.origin
        solid = {b["id"]: self.footprints[b["id"]] for b in every}
        for b, h, _ in plans:
            solid[b["id"]] = solid[b["id"]].difference(h.buffer(.03))
        ids, tree = list(solid), STRtree(list(solid.values()))
        made = cut = 0
        for b, h, high in plans:
            g, cm = self.footprints[b["id"]], round(high * 100)
            others = [solid[ids[i]] for i in tree.query(h.buffer(1)) if ids[i] != b["id"]]
            beside = unary_union(others).buffer(.25) if others else Point(0, 0)
            rim, free, inner = g.boundary.buffer(.13), [], []
            h = h if h.exterior.is_ccw else Polygon(list(h.exterior.coords)[::-1])
            for p, q in segments(h.exterior):
                line = LineString([p, q])
                out = line.intersection(rim).difference(beside)
                parts = sorted((sorted((line.project(Point(c)) for c in (s.coords[0], s.coords[-1]))) for s in getattr(out, "geoms", [out]) if s.geom_type == "LineString" and s.length > .5))
                at = 0
                for s, e in parts:
                    s, e = (0 if s < .2 else s), (line.length if e > line.length - .2 else e)
                    free.append(LineString([line.interpolate(s), line.interpolate(e)]))
                    if s - at > .1:
                        inner.append((line.interpolate(at), line.interpolate(s)))
                    at = e
                if line.length - at > .1:
                    inner.append((line.interpolate(at), line.interpolate(line.length)))
            if not free or not inner or max(f.length for f in free) < .9:
                continue  # closed on all sides: a well of light, or a neighbour's
            n = sum(self.notch(b, f, cm) for f in free)
            if not n:
                continue
            cut += n
            v = b["v"]
            for p, q in inner:
                k = len(v) // 3
                for s, z in ((q, 0), (p, 0), (p, cm), (q, cm)):
                    v.extend((round((s.x - ox) * 100) - b["o"][0], round((s.y - oy) * 100) - b["o"][1], z))
                b["w"].append([[k, k + 1, k + 2, k + 3]])
            posts = []
            for i, f in enumerate(free):
                for e in free[i + 1:]:
                    d = [(p, math.dist(p, q)) for p in f.coords for q in e.coords]
                    p, far = min(d, key=lambda t: t[1])
                    if far < .1 and min(f.length, e.length) > 1:
                        c = Point(p)
                        m = h.representative_point()
                        r = max(.1, c.distance(m))
                        posts += [round((p[0] + (m.x - p[0]) / r * .18 - ox) * 100), round((p[1] + (m.y - p[1]) / r * .18 - oy) * 100)]
            # Photos of arcades in every one of the cities show a row of columns along a long open side.
            columns, m = [], h.representative_point()
            for f in free:
                n = round(f.length / 4.5)
                if f.length > 6.5 and h.area / f.length > 1.3 and n > 1:
                    (px, py), (qx, qy) = f.coords[0], f.coords[-1]
                    nx, ny = -(qy - py) / f.length, (qx - px) / f.length
                    if (m.x - px) * nx + (m.y - py) * ny < 0:
                        nx, ny = -nx, -ny
                    for j in range(1, n):
                        x, y = px + (qx - px) * j / n + nx * .3, py + (qy - py) * j / n + ny * .3
                        if h.contains(Point(x, y)):
                            columns += [round((x - ox) * 100), round((y - oy) * 100)]
            b.setdefault("i", []).append([self.flat(list(h.exterior.coords)[:-1]), cm, posts, *([columns] if columns else [])])
            self.hollow.setdefault(b["id"], []).append(h)
            made += 1
        return made, cut

    @staticmethod
    def standing(b, face, pts, limit):
        """The longest piece of a wall that stands on the ground, as two points: not where it only hangs over a hollow."""
        ring = face[0]
        if not b.get("i"):
            foot = [pts[i] for i in ring if pts[i][2] < limit]
            return max(((p, q) for p in foot for q in foot), key=lambda e: math.dist(e[0][:2], e[1][:2])) if len(foot) > 1 else None
        opened = {frozenset(k) for k in b.get("k", [])}
        pairs = [(pts[i], pts[j]) for i, j in zip(ring, ring[1:] + ring[:1]) if pts[i][2] < limit and pts[j][2] < limit and frozenset((i, j)) not in opened]
        return max(pairs, key=lambda e: math.dist(e[0][:2], e[1][:2])) if pairs else None

    def above(self, b, p):
        """Height of the roof over a point, in metres."""
        v, best = b["v"], 0
        for face in b["r"]:
            ring = [((b["o"][0] + v[i * 3]) / 100 + self.origin[0], (b["o"][1] + v[i * 3 + 1]) / 100 + self.origin[1]) for i in face[0]]
            if len(ring) > 2 and Polygon(ring).buffer(.05).contains(p):
                best = max(best, min(v[i * 3 + 2] for i in face[0]) / 100)
        return best

    @staticmethod
    def tidy(v, face, cm):
        """Takes out a point at the ground that stands by itself between two that were lifted."""
        ring, at = face[0], lambda m: v[m * 3:m * 3 + 3]
        for m in list(ring):
            k = ring.index(m)
            p, q = at(ring[k - 1]), at(ring[(k + 1) % len(ring)])
            x, y, z = at(m)
            if z <= 30 and all(o[2] == cm and abs(o[0] - x) < 4 and abs(o[1] - y) < 4 for o in (p, q)) and len(ring) > 4:
                ring.remove(m)
                ring.remove(ring[k % len(ring)])

    def notch(self, b, free, cm):
        """Takes the lower part out of every wall of a building that runs along a line."""
        v, done, near = b["v"], 0, free.buffer(.16, cap_style="flat")
        ox, oy = self.origin
        at = lambda k: ((b["o"][0] + v[k * 3]) / 100 + ox, (b["o"][1] + v[k * 3 + 1]) / 100 + oy)
        for face in list(b["w"]):
            ring = face[0]
            if max(v[m * 3 + 2] for m in ring) < cm + 15:
                continue
            for k in range(len(ring)):
                i, j = ring[k], ring[(k + 1) % len(ring)]
                if v[i * 3 + 2] > 30 or v[j * 3 + 2] > 30:
                    continue
                p, q = at(i), at(j)
                long = math.dist(p, q)
                if long < .2:
                    continue
                hit = LineString([p, q]).intersection(near)
                if hit.is_empty or hit.geom_type != "LineString" or hit.length < min(.4, long * .6):
                    continue
                t = sorted(((c[0] - p[0]) * (q[0] - p[0]) + (c[1] - p[1]) * (q[1] - p[1])) / long for c in hit.coords)
                t0, t1 = t[0], t[-1]

                def corner(s, z):
                    v.extend((round((p[0] + (q[0] - p[0]) * s / long - ox) * 100) - b["o"][0], round((p[1] + (q[1] - p[1]) * s / long - oy) * 100) - b["o"][1], z))
                    return len(v) // 3 - 1
                start, end = t0 < .2, t1 > long - .2
                new = [corner(0, cm)] if start else [corner(t0, 0), corner(t0, cm)]
                new += [corner(long, cm)] if end else [corner(t1, cm), corner(t1, 0)]
                turned = ring[k:] + ring[:k]  # starts with this edge
                # A wall may stand on a row of points: then the next piece still begins where this one ended.
                low = lambda m: v[m * 3 + 2] <= 30
                after, before = len(turned) > 2 and low(turned[2]), len(turned) > 2 and low(turned[-1])
                face[0] = ([i] if not start or before else []) + new + ([j] if not end or after else []) + turned[2:]
                self.tidy(v, face, cm)
                if not start and not end:
                    b.setdefault("k", []).append([new[0], new[-1]])
                done += 1
                break
        return done
