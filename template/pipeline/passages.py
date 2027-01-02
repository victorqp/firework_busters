"""Ways that run through a building: a gate to a courtyard, an alley below the first floor, a street under a block of flats.

Two sources know them. OpenStreetMap has ways with tunnel=building_passage, and the national map draws the paving on through
the building. Where there is one, the walls get a real opening and the way gets sides and a ceiling.
"""
import math

import numpy as np
from shapely import STRtree, make_valid
from shapely.geometry import LineString, Point, shape
from shapely.ops import linemerge, unary_union

WALK = {"OV-baan", "voetpad", "voetgangersgebied", "rijbaan lokale weg", "inrit", "woonerf", "fietspad", "voetpad op trap"}


class Passages:
    def passages(self):
        """Adds props "pass": [line, width, height, closed by a gate?], and cuts the walls. Returns how many there are."""
        paved = [make_valid(shape(f["geometry"])) for f in self.load("bgt_wegdeel") if not f["properties"].get("relatieve_hoogteligging", 0) and f["properties"].get("functie") in WALK]
        ground = STRtree(paved or [Point(0, 0)])
        owners = [b for c in self.chunks.values() for b in c["buildings"] if self.footprints[b["id"]].area > 4 and max(b["v"][2::3]) > 300]
        shapes = [self.footprints[b["id"]] for b in owners]
        tree, found = STRtree(shapes or [Point(0, 0)]), []

        def through(line, tags):
            """The parts of a way inside buildings that stand against each other."""
            near = [shapes[i] for i in tree.query(line, predicate="intersects")]
            if not near:
                return
            solid = unary_union([g.buffer(.08) for g in near])
            inside = line.intersection(solid)
            inside = linemerge(inside) if inside.geom_type == "MultiLineString" else inside
            for part in getattr(inside, "geoms", [inside]):
                if part.geom_type != "LineString" or part.length < 1.5 or not self.inside.contains(part.centroid):
                    continue
                # Both ends have to lie in the open, or it is a way into the building.
                if any(solid.buffer(-.3).contains(Point(p)) for p in (part.coords[0], part.coords[-1])):
                    continue
                strip = unary_union([paved[i] for i in ground.query(part, predicate="intersects")]).intersection(solid).intersection(part.buffer(4.5, cap_style="flat"))
                over = strip.intersection(part.buffer(.05)).area / max(part.length * .1, .01) if not strip.is_empty else 0
                surveyed = over > .7
                noted = str(tags.get("width", "")).replace(",", ".")
                usual = {"footway": 1.8, "path": 1.8, "steps": 1.8, "cycleway": 2.4, "service": 3, "pedestrian": 3, "busway": 7}.get(tags.get("highway"), 5)
                wide = strip.area / part.length if surveyed else float(noted) if noted.replace(".", "", 1).isdigit() else usual
                wide = min(max(wide, 1.3), 12)
                if surveyed:  # the line of OpenStreetMap is rarely in the middle
                    a, b = part.coords[0], part.coords[-1]
                    long = math.dist(a, b) or 1
                    nx, ny = -(b[1] - a[1]) / long, (b[0] - a[0]) / long
                    c, m = strip.centroid, part.centroid
                    off = (c.x - m.x) * nx + (c.y - m.y) * ny
                    if abs(off) < 2.5:
                        part = LineString([(x + nx * off, y + ny * off) for x, y in part.coords])
                high = str(tags.get("maxheight", "")).replace(",", ".")
                high = float(high) if high.replace(".", "", 1).isdigit() else 0
                tops = [max(owners[i]["v"][2::3]) / 100 for i in tree.query(part, predicate="intersects")]
                high = min(high + .2 if high else (4.3 if tags.get("highway") == "busway" else 3.9 if wide > 4.2 else 2.6), min(tops, default=9) - .35)
                if high < 1.9 or any(part.distance(o[0]) < 1 and part.centroid.distance(o[0]) < 1.2 for o in found):
                    continue
                found.append((part, wide, high, tags.get("access") in ("private", "no") or tags.get("foot") in ("private", "no"), surveyed))

        for e in self.load("osm")["elements"]:
            tags = e.get("tags") or {}
            if e["type"] == "way" and "highway" in tags and tags.get("tunnel") == "building_passage" and tags["highway"] != "platform" and tags.get("area") != "yes" and len(e["geometry"]) > 1:
                through(LineString([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]]), tags)
        mapped = len(found)
        # Paving that the national map draws from one side of a building to the other.
        for g in paved:
            for i in tree.query(g, predicate="intersects"):
                piece = g.intersection(shapes[i].buffer(-.05))
                for q in getattr(piece, "geoms", [piece]):
                    if q.geom_type != "Polygon" or q.area < 3:
                        continue
                    rim = q.exterior.intersection(shapes[i].exterior.buffer(.25) if shapes[i].geom_type == "Polygon" else shapes[i].boundary.buffer(.25))
                    rim = linemerge(rim) if rim.geom_type == "MultiLineString" else rim
                    open_ = sorted((l for l in getattr(rim, "geoms", [rim]) if l.geom_type == "LineString" and l.length > 1.1), key=lambda l: -l.length)
                    if len(open_) != 2 or not .5 < open_[0].length / open_[1].length < 2 or max(l.length for l in open_) > 9:
                        continue
                    a, b = open_[0].interpolate(.5, normalized=True), open_[1].interpolate(.5, normalized=True)
                    way = LineString([a, b])
                    if way.length < 3 or q.buffer(.3).intersection(way).length < way.length * .95 or way.length < .8 * min(l.length for l in open_):
                        continue
                    x = (b.x - a.x) / way.length * .2, (b.y - a.y) / way.length * .2
                    through(LineString([(a.x - x[0], a.y - x[1]), (b.x + x[0], b.y + x[1])]), {"width": str(round(q.area / way.length, 2)), "highway": "footway" if q.area / way.length < 3 else "service"})
        # Cut every wall that a passage goes through.
        self.pass_ways, cut = [], 0
        for line, wide, high, gate, _ in found:
            body = line.buffer(wide / 2, cap_style="flat")
            reach = unary_union([body, LineString([line.coords[0], line.coords[-1]]).buffer(.35).intersection(line.buffer(wide / 2 + .1))]) if line.length < 40 else body
            self.pass_ways.append(body)
            for i in tree.query(reach.buffer(.5), predicate="intersects"):
                cut += self.cut(owners[i], line, wide, round(high * 100))
            x, y = line.coords[0]
            self.chunks[self.key(x, y)]["props"]["pass"].append([self.flat(line.coords), round(wide * 100), round(high * 100), int(bool(gate) or any(math.dist(self.to_rd.transform(*g), (x, y)) < 14 for g in self.cfg.get("gates", [])))])
        self.pass_tree = STRtree(self.pass_ways or [Point(0, 0)])
        print(f"ways through buildings: {len(found)}, of which {mapped} in OpenStreetMap and {sum(f[4] for f in found)} with a surveyed width; {sum(f[3] for f in found)} behind a gate; {cut} walls opened")
        return len(found)

    def cut(self, b, line, wide, high):
        """An opening in every wall of a building where the line goes through it."""
        v, done, far = b["v"], 0, line.buffer(wide / 2 + .02, cap_style="flat")
        # A little longer at both ends: the line stops at the wall, which may be just beyond.
        c = line.coords
        def longer(p, q):
            d = math.dist(p, q) or 1
            return p[0] + (p[0] - q[0]) / d * .6, p[1] + (p[1] - q[1]) / d * .6
        far = LineString([longer(c[0], c[1]), *c, longer(c[-1], c[-2])]).buffer(wide / 2, cap_style="flat", join_style="mitre")
        at = lambda k: ((b["o"][0] + v[k * 3]) / 100 + self.origin[0], (b["o"][1] + v[k * 3 + 1]) / 100 + self.origin[1])
        for face in b["w"]:
            ring = face[0]
            for k in range(len(ring)):
                i, j = ring[k], ring[(k + 1) % len(ring)]
                if v[i * 3 + 2] > 30 or v[j * 3 + 2] > 30:
                    continue
                p, q = at(i), at(j)
                long = math.dist(p, q)
                if long < .3:
                    continue
                hit = LineString([p, q]).intersection(far)
                if hit.is_empty or hit.geom_type != "LineString" or hit.length < .5:
                    continue
                # A wall along the passage is one of its sides and stays.
                s = line.interpolate(max(0, line.project(hit.centroid) - .2))
                e = line.interpolate(min(line.length, line.project(hit.centroid) + .2))
                if s.distance(e) > .01:
                    u = ((e.x - s.x) / s.distance(e), (e.y - s.y) / s.distance(e))
                    if abs((q[0] - p[0]) / long * u[1] - (q[1] - p[1]) / long * u[0]) < .5:
                        continue
                t = sorted(((h[0] - p[0]) * (q[0] - p[0]) + (h[1] - p[1]) * (q[1] - p[1])) / long for h in hit.coords)
                t0, t1 = t[0], t[-1]
                top = max(v[m * 3 + 2] for m in ring)
                if top < high + 15:
                    continue
                def corner(s, z):
                    x = (p[0] + (q[0] - p[0]) * s / long - self.origin[0]) * 100 - b["o"][0]
                    y = (p[1] + (q[1] - p[1]) * s / long - self.origin[1]) * 100 - b["o"][1]
                    v.extend((round(x), round(y), z))
                    return len(v) // 3 - 1
                start, end, new = t0 < .06, t1 > long - .06, []
                new += [corner(0, high)] if start else [corner(t0, 0), corner(t0, high)]
                new += [corner(long, high)] if end else [corner(t1, high), corner(t1, 0)]
                out = ring[:k] + ([] if start else [i]) + new + ([] if end else [j]) + ring[k + 2:] if k + 1 < len(ring) else ([] if end else ring[:1]) + ring[1:k] + ([] if start else [i]) + new
                if not start and not end:
                    b.setdefault("k", []).append([new[0], new[-1]])
                face[0] = out
                done += 1
                break
        return done
