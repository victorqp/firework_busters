"""The small things between the big shapes: kerbs, ragged grass edges, gullies and manholes, stoops, steps and awnings.

Ground kinds meet along lines. What such a line looks like depends on what lies on both sides: a raised kerb between
road and pavement, a flush band between pavement and cycle path, grass growing over the edge of a path.
A chunk gets "edge": [type, what lies behind it, line], with the harder or lower ground on the left of the line:
  k raised kerb, b flush band, g grass over the edge, w leaves over the edge, d gutter or drain
"""
import json
import math
from pathlib import Path

import numpy as np
import shapely
from shapely import STRtree, make_valid
from shapely.geometry import LineString, Point, Polygon, shape
from shapely.ops import unary_union

from paving import role

ROAD, WALK, SOFT = {"asphalt", "brickroad", "busway"}, {"footway", "paving"}, {"grass", "woods"}


def meeting(one, two):
    """What the line looks like where `one`, on the inside, meets `two`."""
    a, b = role(one), role(two)
    if a in WALK and b in WALK and (one.endswith(".gravel") != two.endswith(".gravel")):
        return "b" if one.endswith(".gravel") else None
    if a in ROAD | {"parking"}:
        if b in WALK | SOFT | {"cycleway"}:
            return "k"
        if (b == "yard" or b == "parking" and a in ROAD) or (a == "asphalt" and b == "brickroad"):
            return "b"
    if a in WALK and b in ("cycleway", "yard"):
        return "b"
    if a in WALK | {"cycleway", "sand"} and b in SOFT:
        return "g" if b == "grass" else "w"
    if a == "woods" and b == "grass":
        return "w"
    return None


def rings_of(chunk_ground, unflat):
    for kind, polys in chunk_ground.items():
        for rings in polys:
            yield kind, [unflat(r) for r in rings]


def edges(chunk, order, crossing, corner, size, step=2.5, reach=.18):
    """The lines of one chunk, in metres. `crossing` holds the ways, where kerbs are lowered."""
    def unflat(flat):
        return np.cumsum(np.array(flat, float).reshape(-1, 2), axis=0) / 100
    kinds, shapes, lines = [], [], []
    for kind, rings in rings_of(chunk["ground"], unflat):
        if len(rings[0]) < 3:
            continue
        kinds.append(order.index(kind))
        shapes.append(Polygon(rings[0], [r for r in rings[1:] if len(r) > 2]))
        if kind not in ("water", "yard", "grass"):
            for r in rings:
                area = float(np.sum(r[:, 0] * np.roll(r[:, 1], -1) - np.roll(r[:, 0], -1) * r[:, 1]))
                want = r is rings[0]  # the ground itself on the left, also along a hole
                lines.append((kind, r if (area > 0) == want else r[::-1]))
    if not lines:
        return []
    tree, rank = STRtree(shapes), np.array(kinds)
    starts, ends, owner = [], [], []
    for i, (_, r) in enumerate(lines):
        closed = np.vstack([r, r[:1]])
        for a, b in zip(closed, closed[1:]):
            n = max(1, math.ceil(math.dist(a, b) / step))
            for k in range(n):
                starts.append(a + (b - a) * k / n)
                ends.append(a + (b - a) * (k + 1) / n)
                owner.append(i)
    a, b, owner = np.array(starts), np.array(ends), np.array(owner)
    d = b - a
    long = np.hypot(*d.T)
    normal = np.column_stack([d[:, 1], -d[:, 0]]) / np.maximum(long, 1e-9)[:, None]
    middle = (a + b) / 2

    def top(points):
        """The kind on top at each point; -1 is bare grass."""
        best = np.full(len(points), -1)
        p, s = tree.query(shapely.points(points), predicate="intersects")
        np.maximum.at(best, p, rank[s])
        return best
    inside, outside = top(middle - normal * reach), top(middle + normal * reach)
    # How far the ground behind a kerb goes on: over that distance it rises to the top of the kerb.
    room = np.full(len(a), 30)
    for far in (.6, .9, 1.2, 1.5):
        same = (top(middle + normal * far) == outside) & (room >= (far - .3) * 100 - 1)
        room = np.where(same, round(far * 100), room)
    name = lambda k: order[k] if k >= 0 else "grass"
    x0, y0 = corner
    on_border = lambda p, q: any(abs(p[i] - v) < .02 and abs(q[i] - v) < .02 for i, o in ((0, x0), (1, y0)) for v in (o, o + size))
    low = np.zeros(len(a), bool)
    if len(crossing.geometries):
        more = d / np.maximum(long, 1e-9)[:, None] * 1.3  # a lowered kerb is wider than the line that crosses it
        hit, _ = crossing.query(shapely.linestrings(np.stack([a - more, b + more], 1)), predicate="intersects")
        low[hit] = True
    out, run = [], None
    for i in range(len(a)):
        kind = lines[owner[i]][0]
        what = None
        if long[i] > .02 and name(inside[i]) == kind and not on_border(a[i], b[i]):
            other = name(outside[i])
            what = meeting(kind, other) if other != kind else None
            if what == "k" and low[i]:
                what = "b"
        if run and what and run[0] == (what, name(outside[i]), owner[i]) and np.allclose(run[1][-1], a[i]):
            run[1].append(b[i])
            run[2] = min(run[2], int(room[i]))
        else:
            if run:
                out.append(run)
            run = [(what, name(outside[i]), owner[i]), [a[i], b[i]], int(room[i])] if what else None
    if run:
        out.append(run)
    # A bit of a metre with something else behind it is an error of a few centimetres in the outlines, not a gap in the kerb.
    for i in range(1, len(out)):
        (w0, b0, o0), p0, r0 = out[i - 1]
        (w1, b1, o1), p1, r1 = out[i]
        if w0 == w1 == "k" and o0 == o1 and b0 != b1 and np.allclose(p0[-1], p1[0]):
            if LineString(p1).length < 1.2:
                out[i][0] = (w1, b0, o1)
                out[i][2] = min(r0, r1)
            elif LineString(p0).length < 1.2:
                out[i - 1][0] = (w0, b1, o0)
                out[i - 1][2] = min(r0, r1)
    # A kerb goes on where another one takes over, also on the next square of the map; elsewhere it slopes down to the road.
    spot = lambda p: (round(p[0] * 20), round(p[1] * 20))
    ends = {}
    for (what, *_), pts, _ in out:
        if what == "k":
            for p in (pts[0], pts[-1]):
                ends[spot(p)] = ends.get(spot(p), 0) + 1
    goes_on = lambda p: ends.get(spot(p), 0) > 1 or any(abs(p[i] - v) < .03 for i, o in ((0, x0), (1, y0)) for v in (o, o + size))
    done = []
    for (what, behind, _), pts, wide in out:
        line = LineString(pts).simplify(.03)
        if line.length > (.05 if what == "k" else .25):
            done.append((what, behind, list(line.coords), int(not goes_on(pts[0])) + 2 * int(not goes_on(pts[-1])) if what == "k" else 0, wide))
    return done


class Details:
    """Mixed into the builder."""

    def edges(self):
        ways, x, y = [], *self.origin
        for kind, _, _, flat in self.network():
            p = np.cumsum(np.array(flat, float).reshape(-1, 2), axis=0) / 100
            if len(p) > 1:
                ways.append(LineString(p))
        crossing, count = STRtree(ways), 0
        lengths = {}
        size = self.CHUNK
        for key, chunk in self.chunks.items():
            ci, cj = map(int, key.split(","))
            found = edges(chunk, self.GROUND, crossing, (ci * size, cj * size), size)
            chunk["edge"] = [[what, behind, self.flat([(u + x, v + y) for u, v in line]), *([down, wide] if what == "k" else [])] for what, behind, line, down, wide in found]
            for what, _, line, *_ in found:
                lengths[what] = lengths.get(what, 0) + LineString(line).length
        for f in self.load("bgt_weginrichtingselement_lijn"):
            if f["properties"].get("plus_type") in ("molgoot", "lijnafwatering") and f["properties"].get("relatieve_hoogteligging", 0) == 0:
                line = shape(f["geometry"])
                for part in getattr(line, "geoms", [line]):
                    c = part.interpolate(.5, normalized=True)
                    if part.length > .4 and self.inside.contains(c):
                        self.chunks[self.key(c.x, c.y)].setdefault("edge", []).append(["d", "", self.flat(part.simplify(.05).coords)])
                        count += 1
        print("edges in km:", {k: round(v / 1000, 1) for k, v in lengths.items()}, f"gutters {count}")

    def on_paving(self, p, wide=.42):
        """The same place or one within half a metre where a whole lid lies on one kind of paving; None in the green."""
        if not hasattr(self, "_hard"):
            parts = [(make_valid(shape(f["geometry"])), f["properties"].get("functie") or layer) for layer in ("wegdeel", "ondersteunendwegdeel", "onbegroeidterreindeel") for f in self.load(f"bgt_{layer}")
                     if f["properties"].get("relatieve_hoogteligging", 0) == 0 and f["properties"].get("fysiek_voorkomen") not in ("erf", "groenvoorziening", "zand", "onverhard")]
            self._hard = STRtree([g for g, _ in parts])
        for off in (0, .25, .5):
            for k in range(8 if off else 1):
                q = Point(p.x + off * math.cos(k * math.pi / 4), p.y + off * math.sin(k * math.pi / 4))
                for i in self._hard.query(q, predicate="intersects"):
                    if self._hard.geometries[i].contains(q.buffer(wide * .8, quad_segs=2)) or off == 0 and self._hard.geometries[i].buffer(-.2).contains(q):
                        return q
        return None

    def covers(self):
        """Gullies, manholes and hydrants where the map has them, turned along the kerb."""
        kerbs = [LineString(np.cumsum(np.array(f, float).reshape(-1, 2), axis=0) / 100 + np.array(self.origin)) for c in self.chunks.values() for what, _, f, *_ in c.get("edge", []) if what in "kb" and len(f) > 3]
        tree = STRtree(kerbs)
        for f in self.load("bgt_put"):
            kind = {"kolk": "gully", "inspectie- / rioolput": "manhole", "brandkraan / -put": "hydrant"}.get(f["properties"].get("plus_type") or f["properties"].get("type"), "manhole")
            x, y = f["geometry"]["coordinates"][:2]
            p, deg = Point(x, y), 0
            if not self.inside.contains(p) or self.misplaced(x, y):
                continue
            near = tree.query_nearest(p, max_distance=6) if kerbs else []
            if kind == "gully" and len(near):
                # Water runs along the kerb, so that is where the gully lies: the survey is some decimetres off.
                line = kerbs[near[0]]
                at = line.project(p)
                q = line.interpolate(at)
                u, v = line.interpolate(max(0, at - .3)), line.interpolate(min(line.length, at + .3))
                long = math.hypot(v.x - u.x, v.y - u.y)
                if long > .05 and q.distance(p) < 1.6:
                    p = Point(q.x - (v.y - u.y) / long * .24, q.y + (v.x - u.x) / long * .24)  # the road is on the left
            spot = self.on_paving(p)
            if spot is None:
                self.moved[f"{kind} in the green left out"] += 1
                continue
            p = spot
            x, y = p.x, p.y
            if len(near):
                line = kerbs[near[0]]
                at = line.project(p)
                u, v = line.interpolate(max(0, at - .3)), line.interpolate(min(line.length, at + .3))
                deg = round(math.degrees(math.atan2(v.y - u.y, v.x - u.x)))
            self.chunks[self.key(x, y)]["props"][kind].append([*self.cm(x, y), deg])
        for f in self.load("bgt_weginrichtingselement_vlak"):
            if f["properties"].get("plus_type") == "rooster":
                g = shape(f["geometry"])
                c = g.representative_point()
                if self.inside.contains(c) and g.geom_type == "Polygon" and .05 < g.area < 60:
                    self.chunks[self.key(c.x, c.y)]["props"]["grate"].append([self.flat(g.simplify(.05).exterior.coords[:-1])])
        for f in self.load("bgt_spoor"):
            p = f["properties"]
            if p.get("relatieve_hoogteligging", 0) < 0:
                continue
            line = shape(f["geometry"]).intersection(self.area)
            for part in getattr(line, "geoms", [line]):
                if part.geom_type == "LineString" and part.length > .5:
                    c = part.interpolate(.5, normalized=True)
                    self.chunks[self.key(c.x, c.y)]["props"]["rail"].append([self.flat(part.simplify(.02).coords), int(p.get("functie") == "trein")])
        for f in self.load("bgt_mast"):
            if f["properties"].get("plus_type") == "bovenleidingmast":
                self.object("mast", *f["geometry"]["coordinates"][:2])

    TOYS = {"doel": "goal", "schommel": "swing", "klimtoestel": "climb", "combinatietoestel": "combo", "duikelrek": "tumblebar", "draaitoestel": "carousel", "fitnesstoestel": "fitness", "wip": "seesaw", "evenwichtstoestel": "beam",
            "evenwichttoestel": "beam", "evenwichtsparcours": "beam", "evenwichtsbalk": "beam", "skatetoestel": "skate", "skatebaan": "skate", "glijbaan": "slide", "tafeltennistafel": "tabletennis", "schaaktafel": "tabletennis", "basketbalpaal": "basket", "basketkorf": "basket",
            "doel-basket": "basket", "hobbelelement": "rocker", "hobbeltoestel": "rocker", "veertoestel": "rocker", "veerwip": "rocker", "torsiveerwip": "rocker", "speelhuisje": "playhouse", "speelhuis": "playhouse", "klimhuis-glijbaan": "combo", "boot": "playhouse", "zandspeeltoestel": "playhouse",
            "volleybalinstallatie": "volleynet", "kabelbaan": "cableway", "bokspringpaal": "boulders", "palen": "boulders", "stappaal": "boulders", "zwerfkeien": "boulders", "betonelement": "boulders", "poefs": "boulders", "speelelement": "boulders", "sportcombinatie": "fitness",
            "sporttoestel": "fitness", "turntoestel": "fitness", "klimnet": "climb", "draadcircus": "climb", "schommelcombinatie": "swing", "hangmat": "swing", "voetbalkooi": "goal", "spreekbuis": "talktube"}

    def toys(self):
        """Playgrounds as the city has them in its books: every swing, goal and slide where it stands."""
        put, known = [], []
        for r in self.load("city_speeltoestellen") + self.load("city_things_speeltoestellen"):
            name = (r.get("element") or r.get("toestelgroep") or "").lower()
            model = self.TOYS.get((r.get("omschrijving_element") or "").lower()) or self.TOYS.get(name) or self.TOYS.get(name.split(" ")[0])
            at = r.get("geo_point_2d")
            if not at:
                continue
            x, y = self.to_rd.transform(at["lon"], at["lat"])
            known.append((x, y))  # also what there is no model for: then nothing is made up in its place
            if not model:
                continue
            p = Point(x, y)
            if not self.inside.contains(p) or self.misplaced(x, y) or any(math.dist(q, (x, y)) < .5 for q in put):
                continue
            # A goal looks across the field; everything else faces the nearest path.
            line = self._lines[self._crossing.nearest(p)]
            q = line.interpolate(line.project(p))
            put.append((x, y))
            self.chunks[self.key(x, y)]["props"]["toy"].append([*self.cm(x, y), round(math.degrees(math.atan2(q.y - y, q.x - x))) + (90 if model == "goal" else 0), model])
        if known:
            tree, gone = STRtree([Point(q) for q in known]), 0
            for c in self.chunks.values():
                rows = c["props"].get("play", [])
                keep = [s for s in rows if not len(tree.query(Point(s[0] / 100 + self.origin[0], s[1] / 100 + self.origin[1]), predicate="dwithin", distance=14))]
                gone += len(rows) - len(keep)
                rows[:] = keep
            print(f"playground equipment from the register: {len(put)}, instead of {gone} guesses")

    def fit_trees(self):
        """A tree next to a house is pruned on that side, or grew up narrow: no limb goes through a wall. Adds how wide a crown may be, in per cent."""
        shapes, tops, n = [], [], 0
        for c in self.chunks.values():
            for b in c["buildings"]:
                low = [((b["o"][0] + b["v"][k * 3]) / 100, (b["o"][1] + b["v"][k * 3 + 1]) / 100) for f in b["w"] for k in f[0] if b["v"][k * 3 + 2] < 50]
                walls = [LineString(q) for f in b["w"] for q in [[((b["o"][0] + b["v"][k * 3]) / 100, (b["o"][1] + b["v"][k * 3 + 1]) / 100) for k in f[0]]] if len(q) > 1]
                if low and walls:
                    shapes.append(unary_union(walls))
                    tops.append(max(b["v"][2::3]) / 100)
        tree = STRtree(shapes or [Point(0, 0)])
        for c in self.chunks.values():
            for t in c["props"].get("tree", []):
                del t[4:]
                high = (t[2] or 7) if len(t) > 2 else 7
                near = [shapes[i].distance(Point(t[0] / 100, t[1] / 100)) for i in tree.query(Point(t[0] / 100, t[1] / 100), predicate="dwithin", distance=.42 * high) if tops[i] > high * .28] if shapes else []
                if near:
                    while len(t) < 4:
                        t.append("" if len(t) == 3 else 0)
                    t.append(max(35, round(min(near) / (.42 * high) * 100)))
                    n += 1
        print(f"trees next to a wall: {n}")

    def yards_seen(self):
        """What yards.py found in front of the houses, and the low walls that were noted from photos."""
        seen, path = self.load("yards") or {}, Path(__file__).resolve().parents[2] / "regions" / f"{self.cfg['id']}.looks.json"
        walls = json.loads(path.read_text()).get("yards", {}) if path.exists() else {}
        for c in self.chunks.values():
            for b in c["buildings"]:
                for key, known in (("j", seen), ("u", walls)):
                    b.pop(key, None)
                    if b["g"] and b["id"] in known:
                        b[key] = known[b["id"]]

    def terraces(self):
        """Tables with chairs and parasols outside, where OpenStreetMap says there are any: in the mapped area, or else in front of the door."""
        paved = [make_valid(shape(f["geometry"])) for layer in ("wegdeel", "onbegroeidterreindeel", "ondersteunendwegdeel") for f in self.load(f"bgt_{layer}")
                 if f["properties"].get("relatieve_hoogteligging", 0) == 0 and (layer != "wegdeel" or f["properties"].get("functie") in ("voetpad", "voetgangersgebied", "voetpad op trap"))]
        ground, busy, ways = STRtree(paved), self.buildings_tree(), self.ways_to_keep()
        roads = [make_valid(shape(f["geometry"])) for f in self.load("bgt_wegdeel") if f["properties"].get("relatieve_hoogteligging", 0) == 0 and f["properties"].get("functie") in self.CAR | {"OV-baan", "fietspad", "parkeervlak"}]
        driven = STRtree(roads or [Point(0, 0)])
        put, count = [], 0

        def place(x, y, deg):
            nonlocal count
            p = Point(x, y)
            if (not self.inside.contains(p) or not len(ground.query(p, predicate="intersects")) or len(busy.query(p, predicate="dwithin", distance=.75))
                    or len(ways.query(p, predicate="dwithin", distance=.9)) or self.misplaced(x, y) or any(math.dist(q, (x, y)) < 2.05 for q in put[-400:])):
                return False
            put.append((x, y))
            self.chunks[self.key(x, y)]["props"]["terrace"].append([*self.cm(x, y), round(deg)])
            count += 1
            return True
        fronts = [(b, p, p[1] / 100 + self.origin[0], p[2] / 100 + self.origin[1]) for c in self.chunks.values() for b in c["buildings"] for p in b.get("p", [])]
        tree = STRtree([Point(x, y) for *_, x, y in fronts] or [Point(0, 0)])
        areas = []
        for e in self.load("osm")["elements"]:
            if (e.get("tags") or {}).get("leisure") == "outdoor_seating" and e["type"] == "way" and len(e["geometry"]) > 3:
                g = Polygon([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]]).buffer(0)
                if g.is_empty or not self.inside.contains(g.representative_point()):
                    continue
                areas.append(g)
                box = np.array(g.minimum_rotated_rectangle.exterior.coords)
                u = (box[1] - box[0]) / max(np.hypot(*(box[1] - box[0])), .01)
                v = np.array([-u[1], u[0]])
                c, size = box[:4].mean(0), max(np.hypot(*(box[1] - box[0])), np.hypot(*(box[2] - box[1]))) / 2
                n = min(12, int(size // 2.3))
                for i in range(-n, n + 1):
                    for j in range(-n, n + 1):
                        q = c + u * i * 2.3 + v * j * 2.3
                        if g.contains(Point(q)):
                            place(*q, math.degrees(math.atan2(u[1], u[0])))
        for e in (self.load("osm_places") or {"elements": []})["elements"]:
            tags = e.get("tags") or {}
            seats = tags.get("outdoor_seating")
            if tags.get("amenity") not in ("restaurant", "cafe", "fast_food", "bar", "pub", "ice_cream", "biergarten") or not seats:
                continue
            at = (e["lon"], e["lat"]) if e["type"] == "node" else (e["center"]["lon"], e["center"]["lat"]) if "center" in e else None
            if at is None:
                continue
            spot = Point(self.to_rd.transform(*at))
            near = [fronts[i] for i in tree.query(spot, predicate="dwithin", distance=22) if fronts[i][1][5] == tags.get("name", "")]
            if not near:
                continue
            b, p, x, y = min(near, key=lambda f: math.dist(f[2:], (spot.x, spot.y)))
            if len(p) == 6:
                p.append(1)  # known, whether there are any or not
            if seats == "no" or any(a.distance(Point(x, y)) < 9 for a in areas):
                continue
            ring = [((b["o"][0] + b["v"][n * 3]) / 100, (b["o"][1] + b["v"][n * 3 + 1]) / 100, b["v"][n * 3 + 2] / 100) for n in b["w"][p[0]][0]]
            nx = sum((q[1] - r[1]) * (q[2] + r[2]) for q, r in zip(ring, ring[1:] + ring[:1]))
            ny = sum((q[2] - r[2]) * (q[0] + r[0]) for q, r in zip(ring, ring[1:] + ring[:1]))
            long = math.hypot(nx, ny)
            if long < 1e-6:
                continue
            nx, ny = nx / long, ny / long
            wide, done = max(p[3] / 100, 4), 0
            for out in (1.5, 3.7, 5.9, 8.1):
                for k in range(max(1, int(wide // 2.2))):
                    s = (k - (max(1, int(wide // 2.2)) - 1) / 2) * 2.2
                    # Nobody is served on the other side of a road.
                    way = LineString([(x, y), (x + nx * out - ny * s, y + ny * out + nx * s)])
                    if done < 9 and not any(roads[i].intersection(way).length > 1 for i in driven.query(way, predicate="intersects")) and place(x + nx * out - ny * s, y + ny * out + nx * s, math.degrees(math.atan2(ny, nx))):
                        done += 1
        print(f"tables outside: {count}")

    def stops(self):
        """Bus and tram stops with their platform, and zebra crossings as wide as the road."""
        rows = (self.load("osm_stops") or {}).get("elements", [])
        have = [Point(p[0] / 100 + self.origin[0], p[1] / 100 + self.origin[1]) for c in self.chunks.values() for p in c["props"].get("shelter", [])]
        driven = [make_valid(shape(f["geometry"])) for f in self.load("bgt_wegdeel") if f["properties"].get("relatieve_hoogteligging", 0) == 0
                  and f["properties"].get("functie") in self.CAR | {"OV-baan", "fietspad"}]
        roads, count = STRtree(driven), {}
        lines = []
        for kind, _, _, flat in self.network():
            if kind in ("car", "bus"):
                p = np.cumsum(np.array(flat, float).reshape(-1, 2), axis=0) / 100 + np.array(self.origin)
                if len(p) > 1:
                    lines.append(LineString(p))
        ways = STRtree(lines)
        found = []
        for e in rows:
            if e["type"] == "way" and len(e["geometry"]) > 1:
                pts = [self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]]
                g = Polygon(pts).buffer(0) if len(pts) > 3 and pts[0] == pts[-1] else LineString(pts).buffer(1.1, cap_style="flat")
                if g.geom_type == "Polygon" and g.area > 1:
                    found.append(g)
        self.platforms = STRtree(found)

        def road_from(p):
            """Which way the road lies, in degrees, and how far its middle is."""
            if not lines:
                return 0, 99
            line = lines[ways.nearest(p)]
            q = line.interpolate(line.project(p))
            return math.degrees(math.atan2(q.y - p.y, q.x - p.x)), q.distance(p)
        # Whoever waits looks at the road, also in the shelters of the national map.
        for c in self.chunks.values():
            for s in c["props"].get("shelter", []):
                deg, far = road_from(Point(s[0] / 100 + self.origin[0], s[1] / 100 + self.origin[1]))
                if far < 16:
                    s[2] = round(deg)
        for e in rows:
            tags = e.get("tags") or {}
            if e["type"] == "way":
                pts = [self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]]
                if len(pts) < 2:
                    continue
                g = Polygon(pts).buffer(0) if len(pts) > 3 and pts[0] == pts[-1] else LineString(pts).buffer(1.1, cap_style="flat")
                near = roads.query(g, predicate="intersects")
                g = g.difference(unary_union([driven[i] for i in near]).buffer(.1)) if len(near) else g
                houses = self.buildings_tree().query(g, predicate="intersects")
                g = g.difference(unary_union([self.solid[i] for i in houses])) if len(houses) else g
                for p in getattr(g, "geoms", [g]):
                    if p.geom_type == "Polygon" and 3 < p.area < 900 and self.inside.contains(p.representative_point()):
                        c = p.representative_point()
                        self.chunks[self.key(c.x, c.y)]["props"]["platform"].append([self.flat(p.simplify(.05).exterior.coords[:-1])])
                        count["platforms"] = count.get("platforms", 0) + 1
                continue
            x, y = self.to_rd.transform(e["lon"], e["lat"])
            here = Point(x, y)
            if not self.inside.contains(here):
                continue
            if tags.get("railway") == "tram_stop":
                # The map has it on the rails; the sign stands on the platform next to it.
                self.chunks[self.key(x, y)]["props"]["tramstop"].append(self.cm(x, y))
                beside = self.platforms.query_nearest(here, max_distance=12) if len(self.platforms.geometries) else []
                if len(beside):
                    g = self.platforms.geometries[beside[0]].buffer(-.5)
                    g = g if not g.is_empty else self.platforms.geometries[beside[0]]
                    q = g.exterior.interpolate(g.exterior.project(here)) if g.geom_type == "Polygon" else g.representative_point()
                    deg = round(math.degrees(math.atan2(y - q.y, x - q.x))) + 90
                    if not self.misplaced(q.x, q.y):
                        self.chunks[self.key(q.x, q.y)]["props"]["tramsign"].append([*self.cm(q.x, q.y), deg])
                count["tram stops"] = count.get("tram stops", 0) + 1
            elif tags.get("highway") == "bus_stop":
                deg, far = road_from(here)
                if self.misplaced(x, y):
                    continue
                self.chunks[self.key(x, y)]["props"]["stop"].append([*self.cm(x, y), round(deg + 90), tags.get("name", "")])  # the sign faces the traffic
                count["bus stops"] = count.get("bus stops", 0) + 1
                if tags.get("shelter") == "yes" and all(p.distance(here) > 12 for p in have):
                    # Behind the sign and a little further on, wherever there is room on the pavement.
                    a = math.radians(deg)
                    for back, on in ((1.5, 2.6), (1.5, -2.6), (2.3, 2.6), (2.3, -2.6), (1.5, 0), (2.6, 0)):
                        q = Point(x - math.cos(a) * back - math.sin(a) * on, y - math.sin(a) * back + math.cos(a) * on)
                        body = Point(q).buffer(1.2)
                        if self.misplaced(q.x, q.y) or len(roads.query(body, predicate="intersects")) or len(self.buildings_tree().query(body, predicate="intersects")):
                            continue
                        self.chunks[self.key(q.x, q.y)]["props"]["shelter"].append([*self.cm(q.x, q.y), round(deg)])
                        # A lamp or a sign in the middle of the shelter gives way.
                        for kind in ("lamp", "sign", "bin", "tree", "signpost"):
                            things = self.chunks[self.key(q.x, q.y)]["props"].get(kind, [])
                            things[:] = [t for t in things if math.dist((t[0] / 100 + self.origin[0], t[1] / 100 + self.origin[1]), (q.x, q.y)) > 1.9]
                        have.append(q)
                        break
            elif tags.get("highway") == "crossing" and "zebra" in (tags.get("crossing:markings"), tags.get("crossing_ref"), tags.get("crossing")) and lines:
                near = ways.query_nearest(here, max_distance=3)
                on = roads.query(here, predicate="dwithin", distance=1)
                if not len(near) or not len(on):
                    continue
                line = lines[near[0]]
                at = line.project(here)
                a, b = line.interpolate(max(0, at - 2)), line.interpolate(min(line.length, at + 2))
                long = math.hypot(b.x - a.x, b.y - a.y)
                if long < .5:
                    continue
                nx, ny = -(b.y - a.y) / long, (b.x - a.x) / long
                q = line.interpolate(at)
                over = LineString([(q.x - nx * 14, q.y - ny * 14), (q.x + nx * 14, q.y + ny * 14)])
                road = unary_union([driven[i].buffer(.06) for i in roads.query(over, predicate="intersects") if driven[i].distance(q) < 9]).intersection(over)
                if road.is_empty:
                    continue
                part = min(getattr(road, "geoms", [road]), key=lambda g: g.distance(q))
                if part.geom_type == "LineString" and 2.4 < part.length < 24 and part.distance(q) < 1.5:
                    m = part.interpolate(.5, normalized=True)
                    self.chunks[self.key(m.x, m.y)]["props"]["zebra"].append([*self.cm(m.x, m.y), round(math.degrees(math.atan2(ny, nx))), round(part.length * 100)])
                    count["zebra crossings"] = count.get("zebra crossings", 0) + 1
        print("stops:", count)

    def stoops(self):
        """Platforms, steps and awnings at the doors: outline, and which way they face."""
        homes = self.buildings_tree()
        owner = [i for i, g in self.footprints.items() if g.area > 0]  # in the order of self.solid
        self.entries = {}
        names = {"bordes": "stoop", "toegangstrap": "steps", "luifel": "awning"}
        for f in self.load("bgt_gebouwinstallatie"):
            kind = names.get(f["properties"].get("plus_type") or f["properties"].get("type"))
            if not kind or f["properties"].get("relatieve_hoogteligging", 0) < 0:
                continue
            g = shape(f["geometry"]).buffer(0).simplify(.04)
            for p in ([g] if g.geom_type == "Polygon" else getattr(g, "geoms", [])):
                c = p.representative_point()
                if p.geom_type != "Polygon" or not .15 < p.area < (400 if kind == "awning" else 40) or not self.inside.contains(c):
                    continue
                near = homes.query_nearest(p, max_distance=2)
                if not len(near):
                    self.moved[f"{kind} without a building"] += 1
                    continue
                wall = self.solid[near[0]].boundary
                q = wall.interpolate(wall.project(p.centroid))
                deg = round(math.degrees(math.atan2(p.centroid.y - q.y, p.centroid.x - q.x)))
                self.chunks[self.key(c.x, c.y)]["props"][kind].append([self.flat(p.exterior.coords[:-1]), deg])
                if kind != "awning" or p.area < 7:  # a long awning says nothing about the door
                    self.entries.setdefault(owner[near[0]], []).append((0 if kind == "steps" else 1, q.x, q.y))
        for e in (self.load("osm_stops") or {}).get("elements", []):
            if e["type"] == "node" and (e.get("tags") or {}).get("entrance") not in (None, "exit", "emergency", "garage"):
                here = Point(self.to_rd.transform(e["lon"], e["lat"]))
                near = homes.query_nearest(here, max_distance=1.5)
                if len(near):
                    self.entries.setdefault(owner[near[0]], []).append((0, here.x, here.y))
        for f in self.load("bgt_pand_nummeraanduiding"):
            here = Point(f["geometry"]["coordinates"][:2])
            near = homes.query_nearest(here, max_distance=1.5)
            if len(near):
                self.entries.setdefault(owner[near[0]], []).append((3, here.x, here.y))

    def doors(self):
        """Where the doors are: "h" is [wall, x, y] for each that is known. Steps, stoops and mapped entrances say so exactly, a street
        photo within a few decimetres, and the number on the map only tells which part of a long front has one."""
        looks, count = self.load("looks") or {}, {"steps, stoops, entrances": 0, "photos": 0, "numbers": 0}
        for c in self.chunks.values():
            for b in c["buildings"]:
                pts = [((b["o"][0] + b["v"][i]) / 100, (b["o"][1] + b["v"][i + 1]) / 100, b["v"][i + 2] / 100) for i in range(0, len(b["v"]), 3)]
                walls = {}
                for k, face in enumerate(b["w"]):
                    stands = self.standing(b, face, pts, .6)
                    if b["e"][k] and stands:
                        a, z = stands
                        ring = [pts[i] for i in face[0]]
                        nx = sum((q[1] - r[1]) * (q[2] + r[2]) for q, r in zip(ring, ring[1:] + ring[:1]))
                        ny = sum((q[2] - r[2]) * (q[0] + r[0]) for q, r in zip(ring, ring[1:] + ring[:1]))
                        if (z[0] - a[0]) * -ny + (z[1] - a[1]) * nx < 0:  # from left to right for who looks at it
                            a, z = z, a
                        if math.dist(a[:2], z[:2]) > 1.2:
                            walls[k] = LineString([a[:2], z[:2]])
                if not walls:
                    continue
                known = []
                sure = sorted(self.entries.get(b["id"], []))
                for rank, x, y in sure:
                    if rank > 1:
                        continue
                    p = Point(x - self.origin[0], y - self.origin[1])
                    k = min(walls, key=lambda w: walls[w].distance(p) + (0 if w == b["d"] else .15))
                    if walls[k].distance(p) < 1.6 and all(j != k or math.dist((u, v), (p.x, p.y)) > 1.5 for j, u, v in known):
                        q = walls[k].interpolate(walls[k].project(p))
                        known.append((k, q.x, q.y))
                        count["steps, stoops, entrances"] += 1
                if not known:
                    for k, face in (looks.get(b["id"]) or {}).items():
                        # The numbers of the walls change when the shapes are made again, so they have to agree in size.
                        fits = lambda w: w in walls and abs(walls[w].length - face["size"][0]) < .45
                        k = next((w for w in (b["d"], int(k)) if fits(w)), None)
                        if k is None or face["seen"] < .6:
                            continue
                        line = walls[k]
                        for kind, x, low, wide, high in face["openings"]:
                            if kind == "door" and .75 <= wide <= 1.5 and x > .15 and x + wide < line.length - .1 and low < .9:
                                q = line.interpolate(x + wide / 2)
                                known.append((int(k), q.x, q.y))
                                count["photos"] += 1
                front = walls.get(b["d"])
                if not known and front is not None and front.length > 8.5:
                    for rank, x, y in sure:
                        p = Point(x - self.origin[0], y - self.origin[1])
                        if rank == 3 and front.distance(p) < 14:
                            at = min(max(front.project(p), 1), front.length - 1)
                            q = front.interpolate(at)
                            if all(math.dist((u, v), (q.x, q.y)) > 2.5 for _, u, v in known):
                                known.append((b["d"], q.x, q.y))
                                count["numbers"] += 1
                if known:
                    b["h"] = [[k, round(x * 100), round(y * 100)] for k, x, y in known[:12]]
                    if all(k != b["d"] for k, *_ in known) and walls[known[0][0]].length > 3 and any(r < 2 for r, *_ in sure):
                        b["d"] = known[0][0]  # the steps are on another side than the street of the address
        print("doors known from:", count)
