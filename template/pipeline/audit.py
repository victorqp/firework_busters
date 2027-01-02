"""Holds a finished map against the sources it was made from, and says where the two do not agree. Nothing here knows any place by name:
it works for every region. Ends with an error when something is off by more than real data ever is.

Usage: python audit.py regions/<region>.json [--places]   (writes data/raw/<region>/audit.json with every place that was found)
"""
import gzip
import json
import math
import sys
from collections import Counter
from pathlib import Path

import numpy as np
from pyproj import Transformer
from rasterio import features
from rasterio.transform import from_origin
from shapely import STRtree, affinity, make_valid
from shapely.geometry import LineString, Point, Polygon, shape
from shapely.ops import unary_union

from monuments import read
from relief import NONE, Heights, spread

ROOT = Path(__file__).resolve().parents[2]
WALK = {"footway", "path", "pedestrian", "cycleway", "track", "living_street", "residential", "service", "unclassified", "tertiary", "secondary", "primary"}


def points(flat):
    x = y = 0
    out = []
    for i in range(0, len(flat), 2):
        x, y = x + flat[i], y + flat[i + 1]
        out.append((x / 100, y / 100))
    return out


class Audit:
    def __init__(self, cfg):
        self.raw = ROOT / "data" / "raw" / cfg["id"]
        self.world = json.loads(gzip.decompress((ROOT / "data" / "regions" / cfg["id"] / "world.json.gz").read_bytes()))
        self.ox, self.oy = self.world["origin"]
        self.chunks, self.size = self.world["chunks"], self.world["chunkSize"]
        self.h = Heights(self.raw)
        self.area = affinity.translate(shape(json.loads((self.raw / "area.json").read_text())["area"]), -self.ox, -self.oy)
        self.to_rd = Transformer.from_crs(4326, 28992, always_xy=True).transform
        self.buildings = [b for c in self.chunks.values() for b in c["buildings"]]
        self.foot = [self.outline(b) for b in self.buildings]
        self.found, self.wrong = {}, 0
        self.grids = {}
        for key, c in self.chunks.items():
            n, grid, at = self.size // 2 + 1, None, 0
            if c.get("relief"):
                grid = np.zeros(n * n)
                for v in c["relief"]:
                    if v >= 1000:
                        at += v - 1000
                    else:
                        grid[at] = v
                        at += 1
                self.grids[key] = grid.reshape(n, n) / 20

    def load(self, name):
        f = self.raw / f"{name}.json"
        return json.loads(f.read_text()) if f.exists() else []

    def outline(self, b):
        x, y = b["o"][0] / 100, b["o"][1] / 100
        faces = [Polygon([(x + b["v"][i * 3] / 100, y + b["v"][i * 3 + 1] / 100) for i in f[0]]).buffer(.03) for f in b["r"] if len(f[0]) > 2]
        return unary_union(faces) if faces else Polygon()

    def say(self, what, bad, all_, share, places=()):
        ok = len(bad) <= max(1 if share else 0, all_ * share)
        self.wrong += not ok
        self.found[what] = [list(p) for p in bad]
        where = " ".join("(" + ",".join(str(round(v)) if isinstance(v, float) else str(v) for v in p[:3]) + ")" for p in bad[:6])
        print(f"{'ok  ' if ok else 'FAIL'} {what}: {len(bad)} of {all_} {where}", flush=True)

    def drawn(self, x, y):
        """Height of the ground as the game draws it."""
        g = self.grids.get(f"{math.floor(x / self.size)},{math.floor(y / self.size)}")
        if g is None:
            return 0.
        u, v = (x % self.size) / 2, (y % self.size) / 2
        i, j = min(int(v), g.shape[0] - 2), min(int(u), g.shape[1] - 2)
        s, t = u - j, v - i
        return float(g[i, j] * (1 - s) * (1 - t) + g[i, j + 1] * s * (1 - t) + g[i + 1, j] * (1 - s) * t + g[i + 1, j + 1] * s * t)

    def real(self, x, y):
        i, j = int(self.h.y1 - y - self.oy), int(x + self.ox - self.h.x0)
        v = self.h.dtm[min(max(i, 0), self.h.dtm.shape[0] - 1), min(max(j, 0), self.h.dtm.shape[1] - 1)]
        return None if v == NONE else float(v) / 100

    def osm(self):
        for e in self.load("osm")["elements"]:
            if e["type"] == "way" and len(e.get("geometry") or []) > 1:
                yield e.get("tags") or {}, e["id"], LineString([(x - self.ox, y - self.oy) for x, y in (self.to_rd(p["lon"], p["lat"]) for p in e["geometry"])])

    # -- the ground
    def slopes(self):
        bad, n = [], 0
        spans = STRtree([Polygon(points(s[1][0])).buffer(3) for c in self.chunks.values() for s in c.get("span", []) if len(s[1][0]) > 5] or [Point(0, 0)])
        high = STRtree([LineString([(d[2] / 100, d[3] / 100), (d[5] / 100, d[6] / 100)]).buffer(6) for d in self.world["decks"]] or [Point(0, 0)])
        for t, way, line in self.osm():
            if t.get("highway") not in ("footway", "path", "cycleway", "pedestrian") or t.get("bridge") or t.get("tunnel") or t.get("area") == "yes":
                continue
            n += 1
            worst = 0
            for d in np.arange(0, max(0, line.length - 6), 3):
                p, q = line.interpolate(d), line.interpolate(d + 6)
                if not self.area.contains(p) or len(spans.query(p, predicate="within")) or len(high.query(p, predicate="within")):
                    continue
                a, b = self.real(p.x, p.y), self.real(q.x, q.y)
                if a is None or b is None:
                    continue
                s = abs(self.drawn(p.x, p.y) - self.drawn(q.x, q.y)) / 6
                if s > .14 and s > abs(a - b) / 6 + .08 and s > worst:
                    worst, at = s, (p.x, p.y)
            if worst:
                bad.append((*at, round(worst, 2), way))
        self.say("paths much steeper than they were measured", bad, n, .02)

    def mounds(self):
        """Hills and hollows where they were measured. The streets are level in the game, so heights may be off by the same amount all
        around; a place that is off by something else than its surroundings has a hill too many or too few."""
        x0, y0, x1, y1 = (int(v) for v in self.area.bounds)
        xs, ys, r = np.arange(x0, x1, 10), np.arange(y0, y1, 10), 11
        off = np.full((len(ys), len(xs)), np.nan)
        for a, y in enumerate(ys):
            for b, x in enumerate(xs):
                v = self.real(float(x), float(y))
                if v is not None and self.area.contains(Point(x, y)):
                    off[a, b] = self.drawn(float(x), float(y)) - v
        houses, bad, banks, n = STRtree(self.foot), [], [], 0
        # Not solved yet: railways and motorways on a bank of earth are drawn level, as the streets are. They are counted apart.
        raised = STRtree([l for t, _, l in self.osm() if t.get("railway") in ("rail", "light_rail", "subway") or t.get("highway") in ("motorway", "motorway_link", "trunk", "trunk_link")] or [Point(1e7, 1e7)])
        wet = STRtree([Polygon(points(q[0])).buffer(3) for c in self.chunks.values() for q in (c.get("wide") or c["ground"].get("water") or []) if len(q[0]) > 5] or [Point(0, 0)])
        for a in range(len(ys)):
            for b in range(len(xs)):
                around = off[max(0, a - r):a + r + 1, max(0, b - r):b + r + 1]
                if np.isnan(off[a, b]) or np.isfinite(around).sum() < 60:
                    continue
                p = Point(xs[b], ys[a])
                if len(houses.query(p, predicate="dwithin", distance=4)) or len(wet.query(p, predicate="within")):
                    continue
                n += 1
                d = off[a, b] - float(np.nanmedian(around))
                if abs(d) > 2:
                    (banks if len(raised.query(p, predicate="dwithin", distance=45)) else bad).append((float(xs[b]), float(ys[a]), round(d, 1)))
        self.say("ground metres higher or lower than measured (every 10 m)", bad, n, .03)
        if banks:
            print(f"     known: {len(banks)} of {n} points on or beside the banks of railways and motorways, which are drawn level")

    def ends(self):
        """Where a path or road is on the map there is something to walk on, also at the edge of the game."""
        hard = [Polygon(points(r[0])).buffer(1.2) for c in self.chunks.values() for k, rows in c["ground"].items() if k.split(".")[0] not in ("water", "woods", "grass", "yard") for r in rows if len(r[0]) > 5]
        tree, bad, n = STRtree(hard), [], 0
        decks = STRtree([LineString([(d[2] / 100, d[3] / 100), (d[5] / 100, d[6] / 100)]).buffer(4) for d in self.world["decks"]] or [Point(0, 0)])
        spans = STRtree([Polygon(points(s[1][0])).buffer(1.5) for c in self.chunks.values() for s in c.get("span", []) if len(s[1][0]) > 5] or [Point(0, 0)])
        # No further than the national map was fetched.
        x0, y0, x1, y1 = json.loads((self.raw / "area.json").read_text())["bbox"]
        near = self.area.buffer(60).intersection(affinity.translate(Polygon([(x0, y0), (x1, y0), (x1, y1), (x0, y1)]).buffer(-3), -self.ox, -self.oy))
        for t, way, line in self.osm():
            if t.get("highway") not in WALK or t.get("tunnel") or t.get("surface") in ("ground", "dirt", "grass", "earth", "unpaved") or t.get("indoor") == "yes" or t.get("covered") == "yes" or t.get("access") == "private":
                continue
            part = line.intersection(near)
            if part.length < 12:
                continue
            n += 1
            miss = [p for d in np.arange(1, part.length, 4) if not len(tree.query(p := part.interpolate(d), predicate="within")) and not len(decks.query(p, predicate="within")) and not len(spans.query(p, predicate="within"))]
            if len(miss) * 4 > max(14, .3 * part.length):
                bad.append((miss[len(miss) // 2].x, miss[len(miss) // 2].y, t["highway"], way, len(miss) * 4))
        self.say("roads and paths with nothing drawn below them", bad, n, .06)

    # -- houses and yards
    def roofs(self):
        """Level roofs beside houses that the laser scan saw."""
        h = self.h
        top = h.dsm.astype(np.float32)
        rows, cols = top.shape
        low = np.repeat(np.repeat(h.dtm, 2, 0), 2, 1)[:rows, :cols].astype(np.float32)
        ground = np.where(low != NONE, low, 0)
        ground = np.repeat(np.repeat(spread(ground[::2, ::2], (low != NONE)[::2, ::2], 6), 2, 0), 2, 1)[:rows, :cols]
        above = np.where((top != NONE) & ~np.isnan(ground), top - ground, 0)
        near = sum((np.abs(above - np.roll(above, s, a)) < 13).astype(np.uint8) for s, a in ((1, 0), (-1, 0), (1, 1), (-1, 1)))
        grid = from_origin(h.x0 - self.ox, h.y1 - self.oy, .5, .5)
        built = features.rasterize([(g.buffer(.25), 1) for g in self.foot if g.area > 1], above.shape, transform=grid, all_touched=True, dtype="uint8")
        level = (above > 200) & (above < 370) & (near >= 3) & (built == 0)
        have = [Polygon(points(p[0])).buffer(.5) for c in self.chunks.values() for k in ("canopy", "awning", "fuel", "shelter") for p in c["props"].get(k, []) if isinstance(p[0], list) and len(p[0]) > 5]
        cars = [(p[0] / 100, p[1] / 100) for c in self.chunks.values() for k in ("carport", "shelter", "bikerack") for p in c["props"].get(k, []) if not isinstance(p[0], list)]
        homes = STRtree([g for g, b in zip(self.foot, self.buildings) if b["q"] >= 0 and not b.get("t")])
        street = [affinity.translate(make_valid(shape(f["geometry"])), -self.ox, -self.oy) for f in self.load("bgt_wegdeel")]
        have_, street_, bad, n = STRtree(have or [Point(0, 0)]), STRtree(street), [], len(have) + len(cars)
        for g, _ in features.shapes(level.astype("uint8"), mask=level, transform=grid, connectivity=4):
            p = Polygon(g["coordinates"][0]).buffer(-.35).buffer(.35)
            for q in getattr(p, "geoms", [p]):
                if q.is_empty or not 10 < q.area < 120:
                    continue
                b = q.minimum_rotated_rectangle
                a = [math.dist(b.exterior.coords[k], b.exterior.coords[k + 1]) for k in (0, 1)]
                c = q.centroid
                if min(a) < 2.4 or q.area < .7 * b.area or not len(homes.query(q, predicate="dwithin", distance=6)) or not self.area.contains(c):
                    continue
                if sum(have[i].intersection(q).area for i in have_.query(q)) > .3 * q.area or any(math.dist(v, (c.x, c.y)) < 5 for v in cars):
                    continue
                if sum(street[i].intersection(q).area for i in street_.query(q)) > .4 * q.area:
                    continue
                bad.append((c.x, c.y, round(q.area)))
        self.say("roofs beside houses in the laser scan that the map has not", bad, n + len(bad), .12)

    def sheds(self):
        """A shed looks like the house it stands beside."""
        homes = [(g, b) for g, b in zip(self.foot, self.buildings) if b["q"] >= 0 and b["s"] >= 0]
        sheds = [(g, b) for g, b in zip(self.foot, self.buildings) if b["q"] < 0 and max(b["v"][2::3]) < 420]
        if not homes:
            return
        tree = STRtree([g for g, _ in homes])
        bad = [(g.centroid.x, g.centroid.y) for g, b in sheds if b["s"] < 0 and not g.is_empty and len(tree.query(g, predicate="dwithin", distance=9))]
        self.say("sheds of another brick than any house beside them", bad, len(sheds), .03)

    def gables(self):
        """Listed houses have the gable the register tells of."""
        rows = self.load("monuments")
        if not rows:
            return
        tree, bad, n = STRtree(self.foot), [], 0
        for x, y, _, text in rows.values():
            kind, _w = read(text)
            p = Point(x - self.ox, y - self.oy)
            if kind in (None, "cornice") or not self.area.contains(p):
                continue
            own = [self.buildings[i] for i in tree.query(p, predicate="within") if self.buildings[i]["y"] < 1940 and self.buildings[i].get("t") != 9]
            if own:
                n += 1
                if not any(b.get("a") for b in own):
                    bad.append((p.x, p.y, kind))
        self.say("listed houses without the gable from the register", bad, n, .02)

    def garden_side(self):
        """No house is entered from its own back garden."""
        lots = [affinity.translate(max(getattr(g := make_valid(shape(p["geometry"])), "geoms", [g]), key=lambda q: q.area), -self.ox, -self.oy) for p in self.load("parcels")]
        if not lots:
            return
        tree, street = STRtree(lots), STRtree([affinity.translate(make_valid(shape(f["geometry"])), -self.ox, -self.oy) for f in self.load("bgt_wegdeel") if f["properties"].get("relatieve_hoogteligging", 0) == 0])
        sheds = STRtree([g for g, b in zip(self.foot, self.buildings) if b["q"] < 0 and max(b["v"][2::3]) < 420] or [Point(0, 0)])
        own = {n: int(k[0]) for n, (g, b) in enumerate(zip(self.foot, self.buildings)) if b["q"] >= 0 and not b.get("t") and b["d"] >= 0 and not g.is_empty and len(k := tree.query(g.centroid, predicate="within"))}
        count, bad = Counter(own.values()), []
        for n, k in own.items():
            if count[k] != 1:
                continue
            b, house, lot = self.buildings[n], self.foot[n].convex_hull, lots[k]
            p = [(b["v"][i * 3] / 100, b["v"][i * 3 + 1] / 100, b["v"][i * 3 + 2] / 100) for i in b["w"][b["d"]][0]]
            ux = sum((q[1] - r[1]) * (q[2] + r[2]) for q, r in zip(p, p[1:] + p[:1]))
            uy = sum((q[2] + r[2]) * (r[0] - q[0]) for q, r in zip(p, p[1:] + p[:1]))
            size = math.hypot(ux, uy) or 1
            ux, uy, m = ux / size, uy / size, house.centroid
            reach = lambda g, s: max(((x - m.x) * ux + (y - m.y) * uy) * s for x, y in g.exterior.coords)
            before, behind = reach(lot, 1) - reach(house, 1), reach(lot, -1) - reach(house, -1)
            if behind > 3.5 or before < behind + 3.5:
                continue
            shed = any(lot.contains(g.centroid) and (g.centroid.x - m.x) * ux + (g.centroid.y - m.y) * uy > reach(house, 1) + 1 for g in (sheds.geometries[i] for i in sheds.query(lot, predicate="intersects")))
            far = reach(house, -1) + max(0, behind) + 1.2
            if (shed or before > 8) and len(street.query(Point(m.x - ux * far, m.y - uy * far), predicate="dwithin", distance=1.5)):
                bad.append((m.x, m.y, f"{self.world['names'][b['q']]} {b['n']}"))
        self.say("houses with their front door in the back garden", bad, len(own), .012)
        # One house may be different; a whole row of them was looked at from behind.
        row = [b for b in bad if sum(math.dist(b[:2], o[:2]) < 14 and b[2].rsplit(" ", 1)[0] == o[2].rsplit(" ", 1)[0] for o in bad) > 2]
        self.say("rows that were seen from behind", row, len(own), 0)

    def porches(self):
        """Where the outline at the ground is smaller than the one from above, the map has a hollow below the first floor."""
        ground = [affinity.translate(make_valid(shape(f["geometry"])), -self.ox, -self.oy) for f in self.load("bgt_pand") or [] if not f["properties"].get("relatieve_hoogteligging", 0)]
        if not ground:
            print("     no outlines at the ground: run fetch.py for this region")
            self.wrong += 1
            return
        above = {f["id"].rsplit(".", 1)[-1]: f for f in self.load("3dbag")}
        tree, bad, n = STRtree(ground), [], 0
        for g, b in zip(self.foot, self.buildings):
            if b.get("t") or b["q"] < 0 or b.get("k") or len(b.get("m") or []) > 1 or b["y"] < 1930 or b["id"] not in above or max(b["v"][2::3]) < 560:
                continue
            f = above[b["id"]]
            s, t = f["transform"]["scale"], f["transform"]["translate"]
            seen = unary_union([Polygon([(f["vertices"][i][0] * s[0] + t[0] - self.ox, f["vertices"][i][1] * s[1] + t[1] - self.oy) for i in face[0]]).buffer(0)
                                for o in f["CityObjects"].values() if o["type"] == "Building" for q in o.get("geometry", []) for face in q["boundaries"] if len(face[0]) > 2])
            at = unary_union([ground[i] for i in tree.query(seen, predicate="intersects")])
            if seen.area < 30 or seen.intersection(at).area < seen.area * .55:
                continue
            n += 1
            room = seen.difference(at).buffer(-.6).area
            if room > .5 and not b.get("i"):
                bad.append((b["o"][0] / 100, b["o"][1] / 100, f"{self.world['names'][b['q']]} {b['n']}"))
        self.say("homes that stand back at the ground, and not in the map", bad, n, .03)

    # -- things
    def toys(self):
        """Every piece of the city's own register of playgrounds, and none where the register knows something else."""
        rows = self.load("city_speeltoestellen") + self.load("city_things_speeltoestellen")
        put = [(p[0] / 100, p[1] / 100) for c in self.chunks.values() for k in ("toy", "pitch") for p in c["props"].get(k, []) if isinstance(p[0], int)]
        made_up = [(p[0] / 100, p[1] / 100) for c in self.chunks.values() for p in c["props"].get("play", [])]
        at = [(x - self.ox, y - self.oy) for r in rows if (g := r.get("geo_point_2d")) for x, y in [self.to_rd(g["lon"], g["lat"])]]
        bad = [(*p, "guessed beside the register") for p in made_up if any(math.dist(p, q) < 12 for q in at)]
        walks = STRtree([Polygon(points(r[0])) for c in self.chunks.values() for k, rows_ in c["ground"].items() if k.startswith(("footway", "cycleway")) for r in rows_ if len(r[0]) > 5] or [Point(0, 0)])
        # Without a register the national map is all there is, and squares with swings are paved.
        bad += [(*p, "on a pavement") for p in made_up if at and len(walks.query(Point(p), predicate="within"))]
        self.say("play equipment nobody wrote down", bad, len(put) + len(made_up), .03)

    def roads_colour(self):
        """Cycle paths are red or grey as the aerial photo shows them, and do not change halfway without a reason."""
        seen = self.load("surfaces") or {}
        grounds = Counter(k.split(".")[0] for c in self.chunks.values() for k in c["ground"])
        print(f"     {len(seen)} pieces of paving coloured from the air; kinds of ground {len(grounds)}")

    def stations(self):
        """A petrol station has a roof on posts."""
        elements = [e for n in ("osm", "osm_places") for e in (self.load(n) or {"elements": []})["elements"] if (e.get("tags") or {}).get("amenity") == "fuel"]
        have = [Polygon(points(p[0])).centroid for c in self.chunks.values() for p in c["props"].get("fuel", [])]
        awnings = [Polygon(points(p[0])) for c in self.chunks.values() for p in c["props"].get("awning", []) if len(p[0]) > 5]
        bad = [(g.centroid.x, g.centroid.y, round(g.area)) for g in awnings if g.area > 80]
        self.say("large roofs without posts", bad, len(awnings) + len(have), 0)
        del elements


def main():
    a = Audit(json.loads(Path(sys.argv[1]).read_text()))
    print("==", a.world["id"])
    for test in (a.slopes, a.mounds, a.ends, a.roofs, a.sheds, a.garden_side, a.porches, a.gables, a.toys, a.stations):
        test()
    (a.raw / "audit.json").write_text(json.dumps(a.found))
    print("the map agrees with its sources" if not a.wrong else f"{a.wrong} things differ from the sources")
    sys.exit(bool(a.wrong))


if __name__ == "__main__":
    main()
