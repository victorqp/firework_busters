"""Turn the raw data of one region into the compact world file the game loads.

Usage: python build.py regions/<region>.json

Output: data/regions/<id>/world.json.gz. Coordinates are integers in centimetres
relative to the region's origin (x east, y north), and heights are relative to
the local ground, because the game world is flat. Lists of points are flattened
and delta-encoded, which compresses far better than absolute coordinates.
"""
import gzip
import heapq
import json
import math
import re
import sys
from collections import defaultdict
from pathlib import Path

from pyproj import Transformer
from shapely import STRtree, clip_by_rect, distance, make_valid, points, set_precision
from shapely.geometry import LineString, MultiPoint, Point, Polygon, box, shape
from shapely.ops import linemerge, transform, unary_union
from shapely.prepared import prep

import numpy as np

from details import Details
from pitches import pitches
from hollows import Hollows
from passages import Passages
import paving
from agree import Addresses, agree
from carports import carports, seen
from gardens import Gardens, clear_fronts
from gates import gates
from lean import lean, no_walking
from measured import measure
from mirrored import settle
from paint import layouts, lift, paint, palette, styles
from monuments import listed
from nets import nets
from stations import stations
from relief import NONE, Heights, relief

ROOT = Path(__file__).resolve().parents[2]
CHUNK = 250  # metres
CAR = {"rijbaan lokale weg", "rijbaan regionale weg", "rijbaan autoweg", "rijbaan autosnelweg", "inrit", "woonerf"}
WOODS = {"gemengd bos", "loofbos", "naaldbos", "houtwal"}
# Painted from bottom to top.
GROUND = ["grass", "woods", "yard", "sand", "water", "paving", "asphalt", "brickroad", "parking", "footway", "cycleway", "busway"]
GROUND = paving.kinds(GROUND)


def road_class(props):
    use = props.get("functie", "")
    if use == "fietspad":
        return "cycleway"
    if use == "OV-baan":
        return "busway"
    if use == "parkeervlak":
        return "parking"
    if use == "spoorbaan":
        return "paving"
    if use in CAR:
        return "brickroad" if props.get("fysiek_voorkomen") == "open verharding" else "asphalt"
    return "footway"


def terrain_class(layer, props):
    look = props.get("fysiek_voorkomen", "")
    if layer == "bgt_wegdeel":
        return road_class(props)
    if layer == "bgt_waterdeel":
        return "grass" if props.get("type", "").startswith("greppel") else "water"
    if layer == "bgt_onbegroeidterreindeel":
        return {"erf": "yard", "zand": "sand", "onverhard": "sand"}.get(look, "paving")
    if layer == "bgt_ondersteunendwegdeel":
        return "grass" if look == "groenvoorziening" else "paving"
    return "woods" if look in WOODS else "grass"


def polygons(geom):
    if geom.geom_type == "Polygon":
        return [geom] if geom.area > 0.5 else []
    return [p for g in getattr(geom, "geoms", []) for p in polygons(g)]


class Builder(Details, Passages, Hollows, Gardens):
    CHUNK, GROUND, CAR = CHUNK, GROUND, CAR

    def __init__(self, cfg):
        self.cfg = cfg
        self.raw = ROOT / "data" / "raw" / cfg["id"]
        meta = self.load("area")
        self.area = shape(meta["area"])
        self.inside = prep(self.area)
        self.neighbourhoods = meta["neighbourhoods"]
        minx, miny, maxx, maxy = self.area.bounds
        self.origin = (round((minx + maxx) / 2), round((miny + maxy) / 2))
        self.to_rd = Transformer.from_crs(4326, 28992, always_xy=True)
        self.chunks = defaultdict(lambda: {"ground": {}, "buildings": [], "props": defaultdict(list)})

    def load(self, name):
        path = self.raw / f"{name}.json"
        return json.loads(path.read_text()) if path.exists() else []

    def cm(self, x, y):
        return round((x - self.origin[0]) * 100), round((y - self.origin[1]) * 100)

    def local(self, point):
        return [round(point[0] - self.origin[0], 2), round(point[1] - self.origin[1], 2)]

    def flat(self, coords):
        out, px, py = [], 0, 0
        for c in coords:
            x, y = self.cm(c[0], c[1])
            out += [x - px, y - py]
            px, py = x, y
        return out

    def key(self, x, y):
        return f"{int((x - self.origin[0]) // CHUNK)},{int((y - self.origin[1]) // CHUNK)}"

    def on_landmark(self, geometry):
        """Raised paths are drawn at their real height, not painted on the ground."""
        spot = shape(geometry).centroid
        if self.raised.distance(spot) < 4:
            return True
        return any(l["kind"] == "ring-bridge" and spot.distance(Point(l["at"])) < l["radius"] + 8
                   for l in self.cfg.get("landmarks", []))

    def same_red(self, colours):
        """A cycle path does not change from red to black and back every few metres: a short piece that looks unlike all it touches
        lay in the shade when the photo was taken. Piece -> what it is paved with."""
        rows = [(f["id"], make_valid(shape(f["geometry"])), paving.laid(terrain_class("bgt_wegdeel", f["properties"]), f["properties"], colours.get(f["id"]), False, self.usual, self.grey))
                for f in self.load("bgt_wegdeel") if f["properties"].get("functie") == "fietspad"]
        rows = [r for r in rows if r[2] in ("cycleway", "cycleway.tar")]
        if not rows:
            return {}
        tree, kinds, turned = STRtree([g for _, g, _ in rows]), [k for *_, k in rows], 0
        for _ in range(4):
            for i, (_, g, _) in enumerate(rows):
                size = defaultdict(float)
                for j in tree.query(g, predicate="dwithin", distance=.4):
                    if j != i:
                        size[kinds[j]] += rows[j][1].area
                other = "cycleway" if kinds[i] == "cycleway.tar" else "cycleway.tar"
                if size[other] > g.area and size[other] > 3 * size[kinds[i]]:
                    kinds[i] = other
                    turned += 1
        print(f"pieces of cycle path that get the colour of the rest: {turned}")
        return {r[0]: k for r, k in zip(rows, kinds)}

    def ground(self):
        self.wide = []
        by_class, colours = defaultdict(list), self.load("surfaces") or {}
        # What the brick roads of this place are mostly made of, for those that lie in the shade.
        tar = [r for f in self.load("bgt_wegdeel") if f["properties"].get("functie") in CAR and (f["properties"].get("plus_fysiek_voorkomen") or f["properties"].get("fysiek_voorkomen")) in ("asfalt", "gesloten verharding")
               and (r := paving.redness(colours.get(f["id"]), 0)) is not None]
        self.grey = float(np.median(tar)) if len(tar) > 20 else .06
        reds = [r for f in self.load("bgt_wegdeel") if f["properties"].get("functie") in CAR and f["properties"].get("fysiek_voorkomen") == "open verharding"
                and (r := paving.redness(colours.get(f["id"]), self.grey)) is not None]
        self.usual = "brick" if reds and sum(r > .08 for r in reds) > len(reds) / 2 else "stone"
        noted = defaultdict(float)
        for f in self.load("bgt_wegdeel"):
            if f["properties"].get("functie") in CAR and f["properties"].get("plus_fysiek_voorkomen") in ("gebakken klinkers", "betonstraatstenen"):
                noted[f["properties"]["plus_fysiek_voorkomen"]] += shape(f["geometry"]).area
        if sum(noted.values()) > 5000 and noted["gebakken klinkers"] > .8 * sum(noted.values()):
            self.usual = "clay"
        print(f"brick roads: {sum(r > .08 for r in reds)} of {len(reds)} look red from the air next to asphalt at {self.grey:.2f}, so in the shade they are taken for {self.usual}")
        even = self.same_red(colours)
        for layer in ("bgt_begroeidterreindeel", "bgt_onbegroeidterreindeel", "bgt_ondersteunendwegdeel",
                      "bgt_waterdeel", "bgt_wegdeel"):
            for f in self.load(layer):
                if f["properties"].get("relatieve_hoogteligging", 0) < 0:
                    continue
                if f["properties"].get("relatieve_hoogteligging", 0) > 0 and self.on_landmark(f["geometry"]):
                    continue  # modelled separately
                g = shape(f["geometry"])
                kind = paving.laid(terrain_class(layer, f["properties"]), f["properties"], colours.get(f["id"]), 2 * g.area < .9 * g.length, self.usual, self.grey)
                kind = even.get(f["id"], kind)
                if kind != "grass":  # grass is the colour of the base plane
                    by_class[kind].append(make_valid(shape(f["geometry"])))
        by_class["grass.rough"] += self.rough()
        # Roads, water and grass go on beyond the edge of the game, as far as the data reaches: no road stops in a meadow.
        around = self.area.buffer(160).intersection(box(*self.load("area")["bbox"]))
        minx, miny, maxx, maxy = around.bounds
        edges, inside = prep(around.boundary), prep(around)
        dry = [g for kind, them in by_class.items() if paving.role(kind) in ("paving", "asphalt", "brickroad", "parking", "footway", "cycleway", "busway", "yard") for g in them]
        planks = self.crossings(by_class["water"], dry)
        self.planks = planks
        by_class["paving"] += planks
        dry += planks
        dry_tree = STRtree(dry)
        # Only where a path really crosses the water can one stand over it, and there the bridge is drawn as well.
        for kind, geoms in [(k, g) for k, g in by_class.items() if g]:
            tree = STRtree(geoms)
            for cx in range(int((minx - self.origin[0]) // CHUNK), int((maxx - self.origin[0]) // CHUNK) + 1):
                for cy in range(int((miny - self.origin[1]) // CHUNK), int((maxy - self.origin[1]) // CHUNK) + 1):
                    x, y = self.origin[0] + cx * CHUNK, self.origin[1] + cy * CHUNK
                    cell = box(x, y, x + CHUNK, y + CHUNK)
                    if not inside.intersects(cell):
                        continue
                    part = unary_union([geoms[i] for i in tree.query(cell, predicate="intersects")])
                    part = part.intersection(cell.intersection(around) if edges.intersects(cell) else cell)
                    if kind == "water":  # quays and culverts: what one can walk on is not water
                        part = part.difference(unary_union([dry[i] for i in dry_tree.query(cell, predicate="intersects")]).buffer(.05))
                    if kind == "grass.rough":  # the register of a city and the national map do not agree to the decimetre
                        part = part.difference(unary_union([dry[i] for i in dry_tree.query(cell, predicate="intersects")]).buffer(.03))
                    part = set_precision(part.simplify(0.12), 0.05)
                    rings = [[self.flat(r.coords[:-1]) for r in (p.exterior, *p.interiors)] for p in polygons(part)]
                    if rings:
                        self.chunks[f"{cx},{cy}"]["ground"][kind] = rings
                    if kind == "water":
                        wide = self.wide_part(tree, geoms, dry_tree, dry, x, y).intersection(part)
                        self.wide.append(wide)
                        self.chunks[f"{cx},{cy}"]["wide"] = [[self.flat(r.coords[:-1]) for r in (p.exterior, *p.interiors)] for p in polygons(wide)]

    def rough(self):
        """Grass that is left to grow: cities note how they look after every piece of green."""
        out, mown = [], ("gazon", "speelveld", "sportveld", "trapveld")
        for f in self.load("city_openbaar-groen0"):
            what = (f.get("categorie") or f.get("hoofd_categorie") or "").lower()
            if ("gras" in what or "schraal" in what or what in ("bloemenweide", "oeverrand", "dierenweide", "honden losloop terrein")) and not what.startswith(mown) and (f.get("geo_shape") or {}).get("geometry"):
                out.append(make_valid(transform(self.to_rd.transform, shape(f["geo_shape"]["geometry"]))))
        have = STRtree(out or [Point(0, 0)])
        for f in self.load("bgt_begroeidterreindeel"):
            look = f["properties"].get("plus_fysiek_voorkomen") or f["properties"].get("fysiek_voorkomen")
            if look in ("grasland overig", "ruigte", "rietland", "kruidenrijk gras") and not f["properties"].get("relatieve_hoogteligging", 0):
                g = make_valid(shape(f["geometry"]))
                if not len(have.query(g.representative_point(), predicate="intersects")):
                    out.append(g)
        out = [q for g in out for q in polygons(g) if q.area > 2]
        print(f"rough grass: {len(out)} pieces, {sum(g.area for g in out) / 1e4:.1f} ha")
        return out

    def models(self, register, model):
        """What a city notes about a bench or a bin: finds the model for a place, or nothing."""
        spots = [(self.to_rd.transform(r["geo_point_2d"]["lon"], r["geo_point_2d"]["lat"]), m) for r in self.load(register) if r.get("geo_point_2d") and (m := model(r))]
        tree = STRtree([Point(p) for p, _ in spots] or [Point(0, 0)])

        def find(x, y, far=4):
            near = tree.query_nearest(Point(x, y), max_distance=far) if spots else []
            return [spots[near[0]][1]] if len(near) else []
        return find

    @staticmethod
    def bench(r):
        kind, seat, dark = (r.get("soort") or "").lower(), r.get("zitobject"), (r.get("kleur") or "").startswith("Donker")
        return None if kind == "picknickset" else "benchbeam" if kind == "pure" else "benchstone" if seat == "Beton" else "benchdark" if dark else "bench"

    @staticmethod
    def bin(r):
        return "binframe" if (r.get("soort") or "").startswith("Falco Jona") else "bingrey" if r.get("kleur") == "Grijs" else None

    def crossings(self, water, dry):
        """Decks for paths over water where the map shows no bridge."""
        water, out = [w for w in water if w.area > 8], []
        if not water:
            return out
        wet, land = STRtree(water), STRtree(dry)
        for e in self.load("osm")["elements"]:
            tags = e.get("tags") or {}
            if e["type"] != "way" or "highway" not in tags or tags.get("area") == "yes" or tags.get("tunnel") not in (None, "no") or tags["highway"] in ("construction", "proposed", "platform"):
                continue
            line = LineString([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]])
            hit = [water[i] for i in wet.query(line, predicate="intersects")]
            if not hit:
                continue
            over = line.intersection(unary_union(hit)).difference(unary_union([dry[i] for i in land.query(line, predicate="intersects")]))
            for part in getattr(over, "geoms", [over]):
                if part.geom_type == "LineString" and part.length > .4:
                    out.append(part.buffer(1.7 if tags["highway"] in ("footway", "path", "steps", "cycleway", "pedestrian") else 3, cap_style="square"))
        print(f"bridges added where a path crosses water: {len(out)}")
        return out

    @staticmethod
    def wide_part(tree, geoms, dry_tree, dry, x, y):
        """Water that stops people. One steps over a narrow ditch in the grass, but not into a channel between walls. The
        corners belong to the water too: measured by width alone they would be left over, as floor that looks like water."""
        cell = box(x - 8, y - 8, x + CHUNK + 8, y + CHUNK + 8)  # beyond the edge, or every border of a square would be such a corner
        water = unary_union([geoms[i].intersection(cell) for i in tree.query(cell, predicate="intersects")])
        if water.is_empty:
            return water
        around = water.buffer(1, quad_segs=2).intersection(cell)  # what lies farther away does not matter, and there is a lot of it
        hard = unary_union([make_valid(clip_by_rect(dry[i], *cell.bounds)).intersection(around) for i in dry_tree.query(around, predicate="intersects")])
        water = water.difference(hard.buffer(.05, quad_segs=2))
        open_water = water.buffer(-1.3).buffer(1.4).intersection(water)
        rest, near_hard = [], hard.buffer(.4, quad_segs=2)
        for p in polygons(water.difference(open_water)):
            narrow = p.buffer(-.35).is_empty
            if p.area < 5 and p.distance(open_water) < .05 or not narrow and p.boundary.intersection(near_hard).length > p.length * .4:
                rest.append(p.buffer(.02))
        return unary_union([open_water, *rest])

    def buildings(self):
        count = 0
        self.footprints = {}
        for f in self.load("3dbag"):
            s, t = f["transform"]["scale"], f["transform"]["translate"]
            verts = [[v[i] * s[i] + t[i] for i in range(3)] for v in f["vertices"]]
            attrs = next(o["attributes"] for o in f["CityObjects"].values() if o["type"] == "Building")
            floor = attrs.get("b3_h_maaiveld")
            faces = {"r": [], "w": []}
            for obj in f["CityObjects"].values():
                for geom in obj.get("geometry", []):
                    if geom["lod"] != "2.2":
                        continue
                    sem = geom["semantics"]
                    for shell, values in zip(geom["boundaries"], sem["values"]):
                        for face, value in zip(shell, values):
                            kind = sem["surfaces"][value]["type"]
                            if kind != "GroundSurface":
                                faces["r" if kind == "RoofSurface" else "w"].append(face)
            if floor is None or not faces["r"]:
                continue
            used = {i for group in faces.values() for face in group for ring in face for i in ring}
            cx = sum(verts[i][0] for i in used) / len(used)
            cy = sum(verts[i][1] for i in used) / len(used)
            if not self.inside.contains(Point(cx, cy)):
                continue
            # Merge vertices on a 5 cm grid.
            table, index, remap = [], {}, {}
            for i in used:
                x, y, z = verts[i]
                q = tuple(round(v * 20) * 5 for v in (x - self.origin[0], y - self.origin[1], max(0, z - floor)))
                remap[i] = index.setdefault(q, len(index))
            table = list(index)
            ox, oy = self.cm(cx, cy)

            def clean(face):
                rings = []
                for ring in face:
                    ids = [remap[i] for i in ring]
                    ids = [a for a, b in zip(ids, ids[1:] + ids[:1]) if a != b]
                    if len(set(ids)) >= 3:
                        rings.append(ids)
                    elif not rings:
                        return None  # the outline itself collapsed
                return rings

            ground = [Polygon([verts[i][:2] for i in face[0]]) for o in f["CityObjects"].values() if o["type"] == "Building"
                      for g in o.get("geometry", []) for face in g["boundaries"] if len(face[0]) > 2]
            self.footprints[f["id"].rsplit(".", 1)[-1]] = make_valid(unary_union(ground)) if ground else Point(cx, cy)

            entry = {
                "id": f["id"].rsplit(".", 1)[-1], "y": attrs.get("oorspronkelijkbouwjaar") or 0,
                "f": attrs.get("b3_bouwlagen") or 0, "o": [ox, oy],
                "v": [c for x, y, z in table for c in (x - ox, y - oy, z)],
                "r": [c for c in map(clean, faces["r"]) if c], "w": [c for c in map(clean, faces["w"]) if c]}
            self.chunks[self.key(cx, cy)]["buildings"].append(entry)
            count += 1
        return count

    def addresses(self):
        """Give buildings their house number "n" and street "q" (an index into the street names, or -1)."""
        every = [b for c in self.chunks.values() for b in c["buildings"]]
        shapes = [self.footprints[b["id"]] for b in every]
        tree, found = STRtree(shapes), defaultdict(list)
        for f in self.load("bag_verblijfsobject"):
            p = f["properties"]
            if any(w in (p.get("status") or "").lower() for w in ("ingetrokken", "niet gerealiseerd", "buiten gebruik")):
                continue
            spot = Point(f["geometry"]["coordinates"][:2])
            for i in tree.query(spot, predicate="intersects"):
                found[i].append((int(p["huisnummer"]), (p.get("huisletter") or "").upper(), p["openbare_ruimte_naam"]))
        for i, b in enumerate(every):
            b["n"], b["q"] = "", -1
            if not found[i]:
                continue
            streets = [q for *_, q in found[i]]
            street = max(set(streets), key=streets.count)
            numbers = sorted({(n, letter) for n, letter, q in found[i] if q == street})
            first, last = ("%d%s" % x for x in (numbers[0], numbers[-1]))
            b["n"] = first if first == last else f"{first}-{last}"
            b["q"] = self.name(street)
        print("buildings with a house number:", sum(bool(b["n"]) for b in every))

    def name(self, text):
        return self.street_names.setdefault(text, len(self.street_names))

    def corners(self):
        """Street name signs where named streets meet: [x, y, street, heading, street, heading, ...]."""
        at, where = defaultdict(dict), {}
        skip = {"motorway", "motorway_link", "trunk", "trunk_link", "platform", "steps"}
        for e in self.load("osm")["elements"]:
            tags = e.get("tags") or {}
            if e["type"] != "way" or not tags.get("name") or tags.get("highway") in skip | {None} or tags.get("bridge"):
                continue
            pts = [self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]]
            for i, node in enumerate(e["nodes"]):
                where[node] = pts[i]
                q = pts[i + 1] if i + 1 < len(pts) else pts[i - 1]
                at[node].setdefault(tags["name"], math.degrees(math.atan2(q[1] - pts[i][1], q[0] - pts[i][0])))
        road = STRtree([make_valid(shape(f["geometry"])) for f in self.load("bgt_wegdeel")
                        if road_class(f["properties"]) not in ("footway",) and f["properties"].get("relatieve_hoogteligging", 0) == 0])
        houses = STRtree(list(self.footprints.values()))
        done = []
        for node, names in at.items():
            x, y = where[node]
            if len(names) < 2 or not self.inside.contains(Point(x, y)):
                continue
            if any(math.dist((x, y), p) < 28 and set(names) <= seen for p, seen in done):
                continue  # the other half of the same crossing
            for r in range(3, 15):
                free = [p for a in range(0, 360, 30) for p in [Point(x + r * math.cos(math.radians(a + 15)), y + r * math.sin(math.radians(a + 15)))]
                        if not len(road.query(p.buffer(0.35), predicate="intersects")) and not len(houses.query(p.buffer(0.6), predicate="intersects"))]
                if free:
                    done.append(((x, y), set(names)))
                    self.add("corner", free[0].x, free[0].y, *[v for n, deg in sorted(names.items())[:3] for v in (self.name(n), round(deg) % 180)])
                    break

    # What an address is used for, by the national register, and how the game draws the building.
    USES = {"woonfunctie": 0, "winkelfunctie": 1, "kantoorfunctie": 2, "industriefunctie": 3, "onderwijsfunctie": 4, "sportfunctie": 5,
            "bijeenkomstfunctie": 6, "gezondheidszorgfunctie": 7, "logiesfunctie": 8, "celfunctie": 2}

    @staticmethod
    def category(tags):
        """The kind of place, or None for what has no front of its own, such as a bench."""
        shop, amenity, leisure = tags.get("shop"), tags.get("amenity"), tags.get("leisure")
        if shop in ("supermarket", "department_store", "doityourself", "furniture", "wholesale"):
            return "supermarket"
        if shop in ("bakery", "pastry", "coffee", "ice_cream", "confectionery") or amenity in ("cafe", "ice_cream"):
            return "cafe"
        if amenity in ("restaurant", "fast_food", "food_court"):
            return "food"
        if amenity in ("bar", "pub", "nightclub", "biergarten"):
            return "bar"
        if shop and shop not in ("vacant", "no", "storage_rental"):
            return "shop"
        if leisure in ("fitness_centre", "sports_centre", "sports_hall", "dance", "bowling_alley", "swimming_pool") and tags.get("access") != "private":
            return "gym"
        if amenity in ("pharmacy", "doctors", "dentist", "clinic", "hospital", "veterinary") or tags.get("healthcare"):
            return "care"
        if tags.get("tourism") in ("hotel", "hostel", "guest_house"):
            return "hotel"
        if amenity in ("bank", "police", "post_office", "townhall", "courthouse") or tags.get("office"):
            return "office"
        if amenity in ("cinema", "theatre", "library", "arts_centre", "community_centre", "place_of_worship", "casino") or tags.get("tourism") in ("museum", "gallery"):
            return "culture"
        if amenity in ("school", "childcare", "kindergarten", "college", "university"):
            return "school"
        return None

    WIDTH = {"supermarket": 16, "food": 7, "cafe": 6, "bar": 6, "shop": 6, "gym": 9, "care": 5, "hotel": 7, "office": 5, "culture": 8, "school": 5}

    def places(self):
        """Give buildings their use "t", and shops, restaurants and the like a front "p": [wall, x, y, width, kind, name]."""
        every = [b for c in self.chunks.values() for b in c["buildings"]]
        shapes = [self.footprints[b["id"]] for b in every]
        tree, uses, shops = STRtree(shapes), defaultdict(lambda: defaultdict(float)), []
        for f in self.load("bag_verblijfsobject"):
            p, spot = f["properties"], Point(f["geometry"]["coordinates"][:2])
            if any(w in (p.get("status") or "").lower() for w in ("ingetrokken", "niet gerealiseerd", "buiten gebruik")):
                continue
            kinds = [self.USES[u] for u in (p.get("gebruiksdoel") or "").split(",") if u in self.USES]
            for i in tree.query(spot, predicate="intersects"):
                for k in kinds:
                    uses[i][k] += float(p.get("oppervlakte") or 50) / len(kinds)
            # Only what is registered as a shop. "Meeting" (6) is a restaurant now and then, but as often child care, a community
            # centre or a church hall: without a word from OpenStreetMap it gets no front, or a school turns into a restaurant.
            if 1 in kinds and 4 not in kinds:
                shops.append((spot, "shop"))
        for i, b in enumerate(every):
            u = uses.get(i)
            b["t"] = 0 if not u or u[0] > sum(u.values()) * .3 else max(u, key=u.get)
            if not u and shapes[i].area > 250:
                b["t"] = 3  # large and without an address: a hall
            b["p"] = []
        extra = [{"type": "node", "id": -1 - i, "lon": p["lonlat"][0], "lat": p["lonlat"][1], "tags": p["tags"]} for i, p in enumerate(self.cfg.get("places", []))]
        churches, found, addresses = [], [], Addresses(self.load("bag_verblijfsobject"), shapes)
        for e in extra + self.load("osm")["elements"] + (self.load("osm_places") or {"elements": []})["elements"]:
            tags = e.get("tags") or {}
            kind = self.category(tags)
            church = tags.get("building") in ("church", "cathedral", "chapel")  # also when it is only a sight by now
            if not (kind or church) or tags.get("disused") or "highway" in tags:
                continue
            if e["type"] == "node":
                spot = Point(self.to_rd.transform(e["lon"], e["lat"]))
            elif "center" in e:
                spot = Point(self.to_rd.transform(e["center"]["lon"], e["center"]["lat"]))
            elif len(e.get("geometry") or []) > 2:
                spot = Polygon([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]]).representative_point()
            else:
                continue
            # A church stays one when it became a theatre, and when somebody lives in a corner of it.
            built = church or re.search(r"kerk$", tags.get("name", ""), re.I) and kind == "culture"
            if tags.get("religion", "christian") == "christian" and (built or tags.get("amenity") == "place_of_worship"):
                churches.append((spot, 3 if built else 0))
            if not kind:
                continue
            spot = addresses.settle(spot, tags, kind, [q for q, *_ in found])
            if self.inside.contains(spot) and not any(spot.distance(q) < 6 and (n == tags.get("name", "") or k == kind) for q, k, n in found):
                found.append((spot, kind, tags.get("name", "")))
        self.known_places = len(found)
        print(f"places at their address instead: {len(addresses.moved)}", addresses.moved[:40])
        for spot, homes in churches:
            for i in tree.query(spot.buffer(12), predicate="intersects"):
                if shapes[i].area > 250 and max(every[i]["v"][2::3]) > 1000 and shapes[i].distance(spot) < 12 and ((uses.get(i) or {}).get(0, 0) <= homes or homes and shapes[i].contains(spot)):
                    every[i]["t"] = 9
        # Shops the register knows but OpenStreetMap does not get a front without a name.
        found += [(q, k, "") for q, k in shops if not any(q.distance(o) < 13 for o, *_ in found)]
        rows, homeless, signs = defaultdict(list), 0, []
        order = list(self.WIDTH)
        for spot, kind, name in sorted(found, key=lambda f: (f[2] == "", order.index(f[1]))):
            near = [i for i in tree.query(spot.buffer(9), predicate="intersects") if max(every[i]["v"][2::3]) > 260]
            best = None
            for i in near:
                b, off = every[i], shapes[i].distance(spot)
                for k, face in enumerate(b["w"]):
                    if not b["e"][k]:
                        continue
                    pts = [((b["o"][0] + b["v"][n * 3]) / 100 + self.origin[0], (b["o"][1] + b["v"][n * 3 + 1]) / 100 + self.origin[1], b["v"][n * 3 + 2] / 100) for n in face[0]]
                    stands = self.standing(b, [range(len(pts))] if not b.get("i") else face, pts if not b.get("i") else dict(zip(face[0], pts)), .8)
                    if not stands or max(q[2] for q in pts) < 2.45:
                        continue
                    a, c = stands
                    long = math.dist(a[:2], c[:2])
                    if long < 2.4:
                        continue
                    d = LineString([a[:2], c[:2]]).distance(spot) + off * 3 + (0 if long > 4 else 2) + (0 if k == b["d"] else 1)
                    if best is None or d < best[0]:
                        best = (d, i, k, a, c, long)
            if best is None:
                homeless += 1
                if name:
                    signs.append((spot.x, spot.y, kind, name))  # a sign by the road, so that it can still be found
                continue
            _, i, k, a, c, long = best
            ux, uy = (c[0] - a[0]) / long, (c[1] - a[1]) / long
            rows[i, k, a, c, long].append([(spot.x - a[0]) * ux + (spot.y - a[1]) * uy, min(self.WIDTH[kind], long - .3), kind, name])
        fronts = 0
        for (i, k, a, c, long), row in rows.items():
            row.sort(key=lambda r: r[0])
            row = row[:max(1, int((long - .3) // 2.6))]  # no more fronts than fit
            scale = min(1, (long - .3) / sum(r[1] for r in row))
            at = .15
            for n, (t, width, kind, name) in enumerate(row):
                width = max(2.3, width * scale)
                rest = sum(max(2.3, r[1] * scale) for r in row[n + 1:])
                t = min(max(t, at + width / 2), long - .15 - rest - width / 2)
                at = t + width / 2
                x, y = a[0] + (c[0] - a[0]) * t / long, a[1] + (c[1] - a[1]) * t / long
                every[i]["p"].append([k, *self.cm(x, y), round(width * 100), kind, name])
                fronts += 1
        kinds = defaultdict(int)
        for b in every:
            for p in b["p"]:
                kinds[p[4]] += 1
        print(f"places: {len(found)} known, {fronts} fronts, {homeless} without a building; {dict(kinds)}")
        self.place_count = [len(found), fronts + len(signs)]
        for x, y, kind, name in signs:
            self.object("place", x, y, kind, name)

    def lots(self, every):
        """The parcel of each house that has one to itself, and the sheds."""
        rows = [max(getattr(g := make_valid(shape(p["geometry"])), "geoms", [g]), key=lambda q: q.area) for p in self.load("parcels") or []]
        tree, own, count = STRtree(rows or [Point(0, 0)]), {}, defaultdict(int)
        for n, b in enumerate(every):
            if rows and b["q"] >= 0 and not b.get("t") and self.footprints[b["id"]].area > 20:
                hit = tree.query(self.footprints[b["id"]].centroid, predicate="within")
                if len(hit):
                    own[n] = int(hit[0])
                    count[own[n]] += 1
        small = [self.footprints[b["id"]] for b in every if b["q"] < 0 and max(b["v"][2::3]) < 420]
        # Several houses may share a parcel, with the gardens all on one side of it.
        self.shared = {n for n, k in own.items() if count[k] > 1}
        return rows, {n: k for n, k in own.items() if count[k] == 1 or rows[k].area < count[k] * 260}, STRtree(small or [Point(0, 0)])

    def wrong_side(self, n, b, best, lots, alone, sheds):
        if n not in alone:
            return False
        lot, house, ux, uy = lots[alone[n]], self.footprints[b["id"]], best[4], best[5]
        m = house.centroid
        reach = lambda g, s: max(((x - m.x) * ux + (y - m.y) * uy) * s for x, y, *_ in (g.exterior if g.geom_type == "Polygon" else g.convex_hull.exterior).coords)
        before, behind = reach(lot, 1) - reach(house, 1), reach(lot, -1) - reach(house, -1)
        if behind > 3.5 or before < behind + 3.5:
            return False
        shed = any(lot.contains(g.centroid) and (g.centroid.x - m.x) * ux + (g.centroid.y - m.y) * uy > reach(house, 1) + 1 for g in (sheds.geometries[i] for i in sheds.query(lot, predicate="intersects")))
        far = reach(house, -1) + max(0, behind) + 1.2
        if n in self.shared and (not shed or behind > 1.5 or before > 20):
            return False
        return (shed or before > 8) and len(self.streets_around().query(Point(m.x - ux * far, m.y - uy * far), predicate="dwithin", distance=1.5)) > 0

    def streets_around(self):
        if not hasattr(self, "_streets_around"):
            self._streets_around = STRtree([make_valid(shape(f["geometry"])) for f in self.load("bgt_wegdeel") if f["properties"].get("relatieve_hoogteligging", 0) == 0] or [Point(0, 0)])
        return self._streets_around

    def fronts(self):
        """Mark per wall whether it is in the open ("e": 1, 0 for party walls) and which one faces the street ("d")."""
        every = [b for c in self.chunks.values() for b in c["buildings"]]
        # A wall below the storey of a neighbour that sticks out is in the open.
        shapes = [self.footprints[b["id"]].difference(unary_union(self.hollow[b["id"]]).buffer(.05)) if b["id"] in self.hollow else self.footprints[b["id"]] for b in every]
        tree = STRtree(shapes)
        tops = [max(b["v"][2::3]) / 100 for b in every]
        by_name = defaultdict(list)
        for e in self.load("osm")["elements"]:
            tags = e.get("tags") or {}
            if e["type"] == "way" and tags.get("name") in self.street_names and "highway" in tags and len(e["geometry"]) > 1:
                by_name[self.street_names[tags["name"]]].append(LineString([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]]))
        by_name = {k: unary_union(v) for k, v in by_name.items()}
        roads = STRtree([LineString([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]])
                         for e in self.load("osm")["elements"] if e["type"] == "way" and len(e["geometry"]) > 1
                         and (e.get("tags") or {}).get("highway") in ("residential", "living_street", "unclassified", "tertiary",
                                                                      "secondary", "service", "pedestrian", "footway")])
        paved = STRtree([make_valid(shape(f["geometry"])) for f in self.load("bgt_wegdeel")
                         if f["properties"].get("relatieve_hoogteligging", 0) == 0])
        yards = STRtree([make_valid(shape(f["geometry"])) for f in self.load("bgt_onbegroeidterreindeel")
                         if f["properties"].get("fysiek_voorkomen") == "erf"])
        lots, alone, sheds = self.lots(every)
        self.turned = 0
        looked = away = 0
        looks = ROOT / "regions" / f"{self.cfg['id']}.looks.json"
        read, headings = layouts(looks)[1], json.loads(looks.read_text()).get("headings", {}) if looks.exists() else {}
        for n, b in enumerate(every):
            pts = [((b["o"][0] + b["v"][i]) / 100 + self.origin[0], (b["o"][1] + b["v"][i + 1]) / 100 + self.origin[1], b["v"][i + 2] / 100)
                   for i in range(0, len(b["v"]), 3)]
            b["e"], best, low = [], (1e9, -1), []
            for k, face in enumerate(b["w"]):
                p = [pts[i] for i in face[0]]
                nx = sum((q[1] - r[1]) * (q[2] + r[2]) for q, r in zip(p, p[1:] + p[:1]))
                ny = sum((q[2] - r[2]) * (q[0] + r[0]) for q, r in zip(p, p[1:] + p[:1]))
                size = math.hypot(nx, ny)
                if size < 1e-6:
                    b["e"].append(0)
                    continue
                along = [(-ny * q[0] + nx * q[1]) / size for q in p]
                a, c = p[along.index(min(along))], p[along.index(max(along))]
                mx, my, mz = (a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (min(q[2] for q in p) + max(q[2] for q in p)) / 2
                out = Point(mx + nx / size * 0.5, my + ny / size * 0.5)
                hidden = any(m != n and tops[m] > mz for m in tree.query(out, predicate="intersects"))
                b["e"].append(int(not hidden))
                # The main wall may start on top of a low cellar that sticks out.
                if not hidden and min(q[2] for q in p) < 1 and max(along) - min(along) > .9:
                    low.append((k, a, c, nx / size, ny / size, max(along) - min(along), mx, my, max(q[2] for q in p)))
                if not hidden and min(q[2] for q in p) < 0.5 and max(along) - min(along) > 3:
                    spot = Point(mx + nx / size * 3, my + ny / size * 3)
                    d = spot.distance(roads.geometries[roads.nearest(spot)])
                    own = by_name.get(b["q"])
                    if own is not None and own.distance(spot) < 45:
                        d = own.distance(spot)  # the door is on the side of the street in the address
                    if d < best[0]:
                        best = (d, k, a, c, nx / size, ny / size)
            # A front may be made of several narrow parts, one behind the other, while the back is one wide wall. So where the
            # front would look away from the street in the address, the parts that do look at it count together.
            own = by_name.get(b["q"])
            if own is not None and low:
                at = self.footprints[b["id"]].centroid
                q = own.interpolate(own.project(at)) if own.geom_type == "LineString" else min((g.interpolate(g.project(at)) for g in own.geoms), key=at.distance)
                far = at.distance(q) or 1
                tx, ty = (q.x - at.x) / far, (q.y - at.y) / far
                # Nor is the garage that sticks out the front, but the house behind it. What was read from a photo stays as it was read.
                if far < 45 and (best[1] < 0 or best[4] * tx + best[5] * ty < -.3 or b["id"] not in read):
                    ahead = [v for v in low if v[3] * tx + v[4] * ty > .5]
                    first = min((own.distance(Point(v[6], v[7])) for v in ahead), default=0)
                    ahead = [v for v in ahead if own.distance(Point(v[6], v[7])) < first + 7]
                    if sum(v[5] for v in ahead) > 2.4:
                        k, a, c, ux, uy, *_ = max(ahead, key=lambda v: min(v[5], 6) * v[8])  # the main wall, not the low garage beside it
                        best = (0, k, a, c, ux, uy)
            # The garden lies behind the house. Where the wall that was chosen looks at a shed or a long piece of private ground, and
            # the one across stands at the pavement, the house is entered from there. What a photo showed stays as it was seen.
            if best[1] >= 0 and low and b["id"] not in read and self.wrong_side(n, b, best, lots, alone, sheds):
                there = [v for v in low if v[3] * best[4] + v[4] * best[5] < -.5]
                if there:
                    k, a, c, ux, uy, *_ = max(there, key=lambda v: min(v[5], 6) * v[8])
                    best = (0, k, a, c, ux, uy)
                    self.turned += 1
            # Or a photo showed which way the front looks.
            if b["id"] in headings:
                a = math.radians(headings[b["id"]])
                there = [v for v in low if v[3] * math.sin(a) + v[4] * math.cos(a) > .7]
                if there:
                    k, a, c, ux, uy, *_ = max(there, key=lambda v: v[5] * v[8])
                    best = (0, k, a, c, ux, uy)
            b["d"] = best[1]
            if own is not None and low and best[1] >= 0 and far < 45:
                looked += 1
                away += best[4] * tx + best[5] * ty < -.5
            # Front garden: private ground between the front and the pavement. "g" is its depth in cm.
            b["g"] = 0
            if best[1] >= 0 and tops[n] > 3.6:
                _, _, a, c, ux, uy = best
                mx, my = (a[0] + c[0]) / 2, (a[1] + c[1]) / 2
                # As far as the private ground in front goes on, up to the pavement, a neighbour or whatever else comes next.
                deep = 0
                for step in range(1, 41):
                    p = Point(mx + ux * step * .2, my + uy * step * .2)
                    if len(paved.query(p, predicate="intersects")) or any(m != n for m in tree.query(p, predicate="intersects")):
                        break
                    if len(yards.query(p, predicate="intersects")):
                        deep = step * .2
                    elif step > 3:
                        break
                if deep >= .6:
                    b["g"] = round(min(deep, 6) * 100)

        print(f"fronts that look away from the street in their address: {away} of {looked}; turned round because their garden was before them: {self.turned}")

    def sheds_like_homes(self, every):
        """A shed is built of the same brick as the house on its parcel; without a parcel, as the house next to it."""
        homes = [b for b in every if b["s"] >= 0 and b["q"] >= 0]
        sheds = [b for b in every if b["s"] < 0 and b["q"] < 0 and max(b["v"][2::3]) < 420]
        if not homes or not sheds:
            return
        ox, oy = self.origin if hasattr(self, "origin") else json.loads(gzip.decompress((ROOT / "data" / "regions" / self.cfg["id"] / "world.json.gz").read_bytes()))["origin"]
        shape_of = lambda b: MultiPoint([((b["o"][0] + b["v"][i]) / 100 + ox, (b["o"][1] + b["v"][i + 1]) / 100 + oy) for i in range(0, len(b["v"]), 3)]).convex_hull
        outlines = [shape_of(b) for b in homes]
        tree, lots = STRtree(outlines), [make_valid(shape(p["geometry"])) for p in self.load("parcels") or []]
        ground, n = STRtree(lots or [Point(0, 0)]), 0
        for b in sheds:
            g = shape_of(b)
            lot = next((lots[i] for i in ground.query(g.centroid, predicate="intersects")), None) if lots else None
            near = [i for i in tree.query(g, predicate="dwithin", distance=40)]
            own = [i for i in near if lot is not None and outlines[i].intersection(lot).area > 8]
            own = own or [i for i in near if outlines[i].distance(g) < 12]
            if own:
                b["s"] = homes[min(own, key=lambda i: outlines[i].distance(g))]["s"]
                n += 1
        print(f"sheds of the same brick as the house on their parcel: {n} of {len(sheds)}")

    def colours(self):
        """Give every building palette numbers "c": wall, ground floor, sloped roof, flat roof (-1 when unknown)."""
        every = [b for c in self.chunks.values() for b in c["buildings"]]
        info = {b["id"]: (b["o"][0] / 100, b["o"][1] / 100, b["y"], max(b["v"][2::3]) / 100) for b in every}
        outlines = {b["id"]: [((b["o"][0] + b["v"][i]) / 100, (b["o"][1] + b["v"][i + 1]) / 100) for i in range(0, len(b["v"]), 3)] for b in every}
        chosen = paint(info, outlines, self.raw)
        named, self.styles = styles(info, outlines, ROOT / "regions" / f"{self.cfg['id']}.looks.json")
        order = list(self.styles)
        self.layouts, fronts, tints = layouts(ROOT / "regions" / f"{self.cfg['id']}.looks.json")
        self.layouts, fronts, _ = settle(self.chunks, self.layouts, fronts)
        names = list(self.layouts)
        faces = ROOT / "regions" / f"{self.cfg['id']}.faces.json"  # walls of large buildings that were measured one by one
        faces = json.loads(faces.read_text()) if faces.exists() else {}
        for b in every:
            b.pop("m", None)
            if b["id"] in faces:
                b["m"] = faces[b["id"]]
            b.pop("l", None)
            b.pop("x", None)
            if b["id"] in tints:
                b["x"] = tints[b["id"]]
            if b["id"] in fronts:
                b["l"] = names.index(fronts[b["id"]])
        for b in every:
            b["s"] = order.index(named[b["id"]]) if b["id"] in named else -1
        self.sheds_like_homes(every)
        print("front gardens:", sum(b["g"] > 0 for b in every))
        print("houses with a look noted by eye:", sum(b["s"] >= 0 for b in every))
        flat, slots = [], []
        for b in every:
            wall, base, slope, level, source = chosen[b["id"]]
            for k, c in enumerate((wall, base, slope, level)):
                if c is not None:
                    slots.append((b, k))
                    flat.append(lift(c))
            b["c"] = [-1] * 4
        if not flat:
            return []
        centres, near = palette(flat)
        for (b, k), n in zip(slots, near):
            b["c"][k] = int(n)
        sources = defaultdict(int)
        for b in every:
            sources[chosen[b["id"]][4]] += 1
        print("wall colours from:", dict(sources))
        return ["#%02x%02x%02x" % tuple(int(round(min(255, v))) for v in c) for c in centres]

    # How far each thing stands from the middle of a path at least, in metres; also about its own size.
    ROOM = {"tree": .7, "lamp": .3, "sign": .4, "signal": .3, "bench": .9, "bin": .4, "bikerack": .6, "cabinet": .6, "play": 1.2,
            "bollard": .1, "shelter": 1.6, "art": .8, "postbox": .4, "picnic": 1.1, "planter": .8, "containers": 1.3, "signpost": .3, "board": .7, "billboard": .8,
            "column": .8, "machine": .4, "monument": 1.1, "fountain": 1.8, "flagpole": .2, "barrier": .3, "bitt": .2, "place": 1.2}

    def ways_to_keep(self):
        """Everything people walk, cycle or drive on: the middle of each way with half its width, and the cycle paths as surveyed."""
        if not hasattr(self, "_ways"):
            half = {"cycleway": 1.7, "footway": 1, "path": .9, "pedestrian": 1, "steps": 1, "track": 1.2, "service": 1.6}
            self._lines, self._ways = [], []
            for e in self.load("osm")["elements"]:
                tags = e.get("tags") or {}
                if e["type"] == "way" and "highway" in tags and len(e["geometry"]) > 1 and tags.get("area") != "yes" and tags["highway"] not in ("proposed", "construction", "platform"):
                    line = LineString([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]])
                    self._lines.append(line)
                    self._ways.append(line.buffer(half.get(tags["highway"], 2.4)))
            self._ways += [make_valid(shape(f["geometry"])) for f in self.load("bgt_wegdeel") if f["properties"].get("functie") == "fietspad"]
            self._tree, self._crossing = STRtree(self._ways), STRtree(self._lines)
            self.moved = defaultdict(int)
        return self._tree

    def beside(self, kind, x, y):
        """The same place, or the nearest one next to the path when it stands in the way; None when there is none nearby."""
        room, p = self.ROOM.get(kind), Point(x, y)
        if room is None:
            return x, y
        tree = self.ways_to_keep()
        if not len(tree.query(p, predicate="dwithin", distance=room)):
            return x, y
        around = unary_union([self._ways[i] for i in tree.query(p.buffer(6), predicate="intersects")]).buffer(room + .02)
        if not around.contains(p):
            return x, y
        q = around.boundary.interpolate(around.boundary.project(p))
        if q.distance(p) > 3.5:
            self.moved[f"{kind} left out"] += 1
            return None
        self.moved[f"{kind} moved"] += 1
        return q.x, q.y

    def open_up(self, shp, width=1.8):
        """Cut a gap in a fence, wall or hedge wherever a way crosses it."""
        self.ways_to_keep()
        hits = [shp.intersection(self._lines[i]) for i in self._crossing.query(shp, predicate="intersects")]
        return shp.difference(unary_union(hits).buffer(width)) if hits else shp

    def misplaced(self, x, y):
        """Inside a building or in the water, by an error in one of the sources."""
        if not hasattr(self, "_no"):
            self._no = STRtree([g.buffer(-.3) for g in self.solid] + [make_valid(shape(f["geometry"])) for f in self.load("bgt_waterdeel")
                                                                   if not str(f["properties"].get("type", "")).startswith("greppel")])
        return len(self._no.query(Point(x, y), predicate="within")) > 0

    def add(self, kind, x, y, *extra):
        spot = self.beside(kind, x, y)
        if spot is None:
            return
        x, y = spot
        if kind not in ("name", "corner", "dash") and self.misplaced(x, y):
            self.moved[f"{kind} in a building or water"] += 1
            return
        if self.inside.contains(Point(x, y)):
            self.chunks[self.key(x, y)]["props"][kind].append([*self.cm(x, y), *extra])

    def tall(self, x, y, noted):
        """Height of a tree: as the city noted it, or else as the laser scan saw it."""
        if noted or not self.heights:
            return noted
        top = self.heights.above(x, y, 1.5)
        return round(min(top, 32)) if top == top and top > 2.5 else 0

    def buildings_tree(self):
        if not hasattr(self, "_houses"):
            self._houses = STRtree(self.solid)
        return self._houses

    def object(self, kind, x, y, *extra):
        """Street furniture, turned towards the nearest path: [x, y, heading in degrees, ...]."""
        spot = self.beside(kind, x, y)
        if spot is None or self.misplaced(*spot):
            self.moved[f"{kind} left out"] += 1
            return
        self.ways_to_keep()
        p = Point(spot)
        line = self._lines[self._crossing.nearest(p)]
        q = line.interpolate(line.project(p))
        if self.inside.contains(p):
            # The survey notes every part of a playground or a row of stands; one model covers several of them.
            room = {"play": 3.2, "art": 14, "bikerack": 2.1, "board": 1.6, "containers": 3, "picnic": 2, "machine": 1}.get(kind, .8)
            if not hasattr(self, "_placed"):
                self._placed = defaultdict(list)
            if any(math.dist(o, (p.x, p.y)) < room for o in self._placed[kind]):
                return
            self._placed[kind].append((p.x, p.y))
            self.chunks[self.key(p.x, p.y)]["props"][kind].append([*self.cm(p.x, p.y), round(math.degrees(math.atan2(q.y - p.y, q.x - p.x))), *extra])

    def bridge_rails(self):
        """One railing on either side of a bridge over water. The national map often has the real ones; otherwise they follow
        the edge of the whole bridge, not of every path on it, or a cycle path next to a footpath would get four."""
        real = [shape(f["geometry"]) for f in self.load("bgt_scheiding_lijn") if f["properties"].get("relatieve_hoogteligging", 0) > 0 and f["properties"].get("type") == "hek"]
        rails, n, known = STRtree(real or [Point(0, 0)]), 0, 0
        pieces = [w for w in self.wide if not w.is_empty] or [Point(0, 0)]
        wet = STRtree(pieces)
        whole = unary_union([g.buffer(.12) for _, g in self.bridge_decks()])
        for deck in polygons(whole):
            own = [real[i] for i in rails.query(deck.buffer(.6), predicate="intersects")] if real else []
            # Only the water around this bridge: that of a whole city takes seconds, for every one of its bridges.
            near = deck.buffer(4).envelope
            water = unary_union([pieces[i].intersection(near) for i in wet.query(near, predicate="intersects")])
            over = deck.boundary.intersection(water.buffer(1.2))
            if over.length < 3:
                continue
            if sum(r.length for r in own) > over.length * .45:
                edges, known = unary_union(own), known + 1
            else:
                # Not across the ends, where one walks on: only where there is water right outside.
                edges = deck.buffer(-.15).boundary.intersection(water.buffer(.5))
            if edges.geom_type == "MultiLineString":
                edges = linemerge(edges)
            for r in getattr(edges, "geoms", [edges]):
                if r.geom_type == "LineString" and r.length > 1.2 and self.inside.contains(r.centroid):
                    x, y = r.coords[0][:2]
                    self.chunks[self.key(x, y)]["props"]["fence"].append(["hek", self.flat(r.simplify(.05).coords), 100])
                    n += 1
        print(f"bridges: {n} railings, {known} bridges as surveyed")

    def props(self):
        trees = []
        for t in self.load("city_bomen"):
            x, y = self.to_rd.transform(*t["geo_shape"]["geometry"]["coordinates"])
            digits = "".join(c if c.isdigit() else " " for c in t.get("hoogte") or "").split()
            species = (t.get("boomsoort") or "").split(" ")[0]
            trees.append(Point(x, y))
            self.add("tree", x, y, self.tall(x, y, int(digits[-1]) if digits else 0), species)
        # The national map also has trees that are not in the municipal register.
        known = unary_union([p.buffer(2) for p in trees]) if trees else Point(0, 0)
        known = prep(known)
        for f in self.load("bgt_vegetatieobject_punt"):
            x, y = f["geometry"]["coordinates"][:2]
            if not known.contains(Point(x, y)):
                self.add("tree", x, y, self.tall(x, y, 0), "")
        kinds = {
            "bgt_paal": {"lichtmast": "lamp", "afsluitpaal": "bollard", "poller": "bollard", "verkeersregelinstallatiepaal": "signal", "vlaggenmast": "flagpole"},
            "bgt_straatmeubilair": {"fietsenrek": "bikerack", "bank": "bench", "picknicktafel": "picnic", "abri": "shelter", "speelvoorziening": "play",
                                    "kunstobject": "art", "brievenbus": "postbox", "reclamezuil": "column", "betaalautomaat": "machine", "slagboom": "barrier",
                                    "bolder": "bitt", "fontein": "fountain", "herdenkingsmonument": "monument"},
            "bgt_bak": {"afvalbak": "bin", "bloembak": "planter", "afval apart plaats": "containers", "container": "containers"},
            "bgt_bord": {"wegwijzer": "signpost", "informatiebord": "board", "reclamebord": "billboard"}, "bgt_kast": None}
        known = {"bench": self.models("city_zitbanken0", self.bench), "bin": self.models("city_afvalbakken0", self.bin)}
        # Only what stands on the ground; 7000 and 60 are slips of the pen or spotlights.
        tall = self.models("city_data-openbare-verlichting", lambda r: round(r["lph_armatuur"]) if 300 <= (r.get("lph_armatuur") or 0) <= 1800 else None)
        for layer, names in kinds.items():
            for f in self.load(layer):
                kind = "cabinet" if names is None else names.get(f["properties"].get("plus_type"))
                x, y = f["geometry"]["coordinates"][:2]
                if kind in ("lamp", "bollard"):
                    self.add(kind, x, y, *(tall(x, y, 2) if kind == "lamp" else []))
                elif kind:
                    self.object(kind, x, y, *(known[kind](x, y) if kind in known else []))
        for f in self.load("bgt_overigbouwwerk"):
            if f["properties"].get("type") in ("overkapping", "open loods") and f["properties"].get("relatieve_hoogteligging", 0) == 0:
                for p in polygons(make_valid(shape(f["geometry"])).simplify(.1)):
                    c = p.representative_point()
                    if self.inside.contains(c) and p.area > 3 and not len(self.buildings_tree().query(p.buffer(-.5), predicate="intersects")):
                        top = self.heights.above(c.x, c.y, 1.5) if self.heights else 0
                        self.chunks[self.key(c.x, c.y)]["props"]["canopy"].append([self.flat(p.exterior.coords[:-1]), round(min(max(top if top == top else 0, 2.5), 6) * 100)])
        # What a city lists on top of the national map; `object` leaves out what stands there already.
        for name, kind in {"banken": "bench", "fietsenrekken": "bikerack", "afvalbakken": "bin"}.items():
            for r in self.load(f"city_things_{name}"):
                self.object(kind, *self.to_rd.transform(r["geo_point_2d"]["lon"], r["geo_point_2d"]["lat"]))
        lamps = [Point(p[0] / 100 + self.origin[0], p[1] / 100 + self.origin[1]) for c in self.chunks.values() for p in c["props"].get("lamp", [])]
        there = STRtree(lamps)
        for r in self.load("city_things_lichtmasten"):
            p = Point(self.to_rd.transform(r["geo_point_2d"]["lon"], r["geo_point_2d"]["lat"]))
            if not lamps or not len(there.query(p, predicate="dwithin", distance=4)):
                self.add("lamp", p.x, p.y)
        self.bridge_rails()
        for f in self.load("city_ndw-verkeersborden-eindhoven"):
            g = f.get("geometry") or {}
            coords = (g.get("geometry") or g).get("coordinates")
            if coords:
                self.add("sign", *self.to_rd.transform(*coords[:2]), f.get("properties_rvvcode") or "")
        for f in self.load("bgt_openbareruimtelabel"):
            p = f["properties"]
            self.add("name", *f["geometry"]["coordinates"][:2], p.get("openbareruimtenaam", ""))

    def flyovers(self):
        """Finds the cycle and foot bridges that go over a road, and the paths that lead up to them. How high they are is
        measured later, see lift()."""
        soft = {"cycleway", "footway", "path", "pedestrian", "track"}
        ways = []
        for e in self.load("osm")["elements"]:
            tags = e.get("tags") or {}
            if e["type"] == "way" and "highway" in tags and len(e["geometry"]) > 1 and tags.get("area") != "yes":
                pts = [self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]]
                layer = tags.get("layer", "0")
                ways.append((tags, e["nodes"], LineString(pts), int(layer) if layer.lstrip("-").isdigit() else 0))
        roads = [w for w in ways if w[0]["highway"] not in soft | {"steps", "service", "platform"}]
        paths = [w for w in ways if w[0]["highway"] in soft | {"steps"}]
        bridges = [w for w in paths if w[0].get("bridge")]

        def seen(p):
            """What the laser scan saw at a point, the lower part of it, in cm above sea level."""
            i, j = int((self.heights.y1 - p.y) * 2), int((p.x - self.heights.x0) * 2)
            v = self.heights.dsm[max(0, i - 2):i + 3, max(0, j - 2):j + 3]
            v = v[v != NONE]
            return float(np.percentile(v, 30)) if len(v) else None

        def over(path, road):
            """Whether a path really passes above a road: two bridges side by side over a canal are not one over the other."""
            cross = road.intersection(path)
            if cross.is_empty or not self.heights:
                return not cross.is_empty
            p = cross if cross.geom_type == "Point" else cross.representative_point()
            top, at = seen(p), road.project(p)
            beside = [v for d in (-14, -10, 10, 14) if 0 <= at + d <= road.length and (v := seen(road.interpolate(at + d))) is not None]
            i, j = int(self.heights.y1 - p.y), int(p.x - self.heights.x0)
            land = self.heights.dtm[max(0, i - 25):i + 26, max(0, j - 25):j + 26]
            land = land[land != NONE]
            # Above the road, and above the streets around: a road that is low over the water says little.
            return top is None or (not beside or top - float(np.median(beside)) > 230) and (not len(land) or top - float(np.percentile(land, 70)) > 180)
        high = [w for w in bridges if any(r[3] < w[3] and r[2].crosses(w[2]) and over(w[2], r[2]) for r in roads)]
        # The approach spans that touch a raised bridge belong to it.
        nodes = {n for w in high for n in w[1]}
        high += [w for w in bridges if w not in high and nodes & set(w[1])]
        self.raised = unary_union([w[2] for w in high]) if high else Point(0, 0)
        self.up = {"graph": defaultdict(list), "where": {}, "high": [], "near": []}
        if not high:
            return
        graph, where = self.up["graph"], self.up["where"]
        for k, (tags, ids, line, _) in enumerate(paths):
            above = any(tags is w[0] for w in high)
            chain, pts = [ids[0]], list(line.coords)
            where[ids[0]] = pts[0]
            for i in range(1, len(pts)):
                (ax, ay), (bx, by) = pts[i - 1], pts[i]
                n = max(1, math.ceil(math.hypot(bx - ax, by - ay) / 3))
                for j in range(1, n + 1):
                    node = ids[i] if j == n else (k, i, j)
                    where[node] = (ax + (bx - ax) * j / n, ay + (by - ay) * j / n)
                    chain.append(node)
            if above:
                self.up["high"].append((tags, chain))
            else:
                for a, b in zip(chain, chain[1:]):
                    graph[a].append((b, tags))
                    graph[b].append((a, tags))
        # The paths up to 250 m away: there the ground is taken as it was measured.
        far = {n: 0. for _, chain in self.up["high"] for n in chain}
        queue = [(0., str(n), n) for n in far]
        heapq.heapify(queue)
        while queue:
            d, _, a = heapq.heappop(queue)
            if d > far[a]:
                continue
            for b, _ in graph[a]:
                e = d + math.dist(where[a], where[b])
                if e < min(250, far.get(b, 1e9)):
                    far[b] = e
                    self.up["near"].append(LineString([where[a], where[b]]))
                    heapq.heappush(queue, (e, str(b), b))

    def lift(self, ground, level):
        """Bridges over a road, as high as the laser scan saw them, and what leads up to them where that is not an embankment
        but stairs or a ramp on posts. Returns [1, or 2 for the deck of a landmark, half width, x, y, z, x, y, z] in cm."""
        if not self.up["high"]:
            return []
        h, where = self.heights, self.up["where"]

        def at(grid, x, y):
            i, j = int(h.y1 - y), int(x - h.x0)
            return float(grid[min(max(i, 0), grid.shape[0] - 1), min(max(j, 0), grid.shape[1] - 1)])

        def top(x, y):
            """The lower part of what was seen around a point: the deck, not the railing or a tree above it."""
            i, j = int((h.y1 - y) * 2), int((x - h.x0) * 2)
            seen = h.dsm[max(0, i - 2):i + 3, max(0, j - 2):j + 3]
            seen = seen[seen != NONE]
            seen = seen - at(level, x, y)
            seen = seen[seen < 950]  # higher up there are cables, masts and trees
            return float(np.percentile(seen, 30)) if len(seen) else math.nan

        rings = {l["name"]: l for l in self.cfg.get("landmarks", []) if l["kind"] == "ring-bridge"}
        z, out = {}, []
        # A ring is level; what meets it takes its height.
        for tags, chain in self.up["high"]:
            if tags.get("name") in rings:
                rings[tags["name"]].setdefault("seen", []).extend(v for n in chain if not math.isnan(v := top(*where[n])))
        for l in rings.values():
            if l.get("seen"):
                l["deck"] = round(float(np.median(l.pop("seen"))) / 100, 2)
        for tags, chain in self.up["high"]:
            if tags.get("name") in rings:
                z.update((n, rings[tags["name"]]["deck"] * 100) for n in chain)
        for tags, chain in self.up["high"]:
            if tags.get("name") in rings:
                continue
            seen = np.array([top(*where[n]) for n in chain])
            good = ~np.isnan(seen)
            if not good.any():
                continue
            seen = np.interp(np.arange(len(seen)), np.nonzero(good)[0], seen[good])
            calm = [float(np.median(seen[max(0, k - 2):k + 3])) for k in range(len(seen))]
            for n, v in zip(chain, calm):
                z.setdefault(n, v)
        half = lambda tags: 175 if tags["highway"] == "cycleway" else 110
        add = lambda kind, tags, a, b: out.append([kind, 250 if kind == 2 else half(tags), *self.cm(*where[a]), round(z[a]), *self.cm(*where[b]), round(z[b])])
        for tags, chain in self.up["high"]:
            for a, b in zip(chain, chain[1:]):
                if a in z and b in z:
                    add(2 if tags.get("name") in rings else 1, tags, a, b)
        # From both ends on, until the ground is there.
        queue, done, steep = [n for _, chain in self.up["high"] for n in (chain[0], chain[-1]) if n in z], set(z), 0
        for a in queue:
            if abs(at(ground, *where[a]) - z[a]) < 30:
                continue
            for b, tags in self.up["graph"][a]:
                if b in done:
                    continue
                d, stairs = math.dist(where[a], where[b]), tags["highway"] == "steps"
                low, seen, fall = at(ground, *where[b]), top(*where[b]), d * (60 if stairs else 14) + 15
                if abs(low - z[a]) <= fall:
                    z[b] = low  # back on the ground
                elif not math.isnan(seen) and abs(seen - z[a]) <= fall and seen > low + 40:
                    z[b] = seen
                else:
                    z[b] = z[a] + math.copysign(min(fall - 10, abs(low - z[a])), low - z[a])
                    steep += 1
                done.add(b)
                add(1, tags, a, b)
                queue.append(b)
        print(f"bridges over roads: {len(self.up['high'])} ways, {len(out)} pieces, {steep} without a measured height; highest {max((d[4] for d in out), default=0) / 100:.1f} m")
        return out

    def network(self):
        """Ways for traffic and bots: [kind, one-way, max speed, points]."""
        kinds = {"footway": "foot", "path": "foot", "pedestrian": "foot", "steps": "foot", "cycleway": "bike",
                 "busway": "bus"}
        houses = STRtree(self.solid)
        car_ground = [make_valid(shape(f["geometry"])).buffer(.3) for f in self.load("bgt_wegdeel") if f["properties"].get("functie") in CAR]
        on_road = STRtree(car_ground)
        out = []
        for e in self.load("osm")["elements"]:
            tags = e.get("tags") or {}
            if e["type"] == "way" and tags.get("railway") in ("tram", "light_rail") and tags.get("tunnel") != "yes" and int(re.sub(r"\D", "", tags.get("layer", "0")) or 0) < 2:
                line = LineString([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]]).intersection(self.area)
                for part in getattr(line, "geoms", [line]):
                    if part.geom_type == "LineString" and part.length > 1:
                        out.append(["tram", int(tags.get("oneway", "yes") != "no"), 50, self.flat(part.coords)])
                continue
            if e["type"] != "way" or "highway" not in tags or tags.get("area") == "yes":
                continue
            if tags["highway"] in ("motorway", "motorway_link", "trunk", "trunk_link", "platform", "construction", "proposed"):
                continue
            line = LineString([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]])
            if not self.inside.intersects(line):
                continue
            if e["id"] in getattr(self, "under", {}):
                line = line.difference(unary_union(self.under[e["id"]]))
            speed = tags.get("maxspeed", "30")
            kind = kinds.get(tags["highway"], "car")
            if kind == "car":
                # Private lanes, car park aisles and roads that turn out to be a pavement are for walking only.
                under = [car_ground[i] for i in on_road.query(line, predicate="intersects")]
                part_on = line.intersection(unary_union(under)).length / max(line.length, .1) if under else 0
                if tags["highway"] == "track" or tags.get("service") or "no" in (tags.get("motor_vehicle"), tags.get("motorcar")) or tags.get("access") in ("private", "no") or part_on < .85:
                    kind = "foot"
            # Passages through buildings are walls in the game, so the way ends in front of them.
            solid = [self.solid[i] for i in houses.query(line, predicate="intersects")]
            if solid and line.intersection(unary_union(solid)).length > 2:
                # Half a metre from every wall, except in an opening that is there to walk through.
                block = unary_union(solid).buffer(.6)
                gaps = [self.pass_ways[i].buffer(.1) for i in self.pass_tree.query(line, predicate="intersects")] if self.pass_ways else []
                line = line.difference(block.difference(unary_union(gaps)) if gaps else block)
            if kind in ("car", "bus"):
                # Only where there is a road to drive on: not beyond the edge or where it dives under something.
                line = line.intersection(self.area)
                if kind == "car" and under:
                    line = line.intersection(unary_union(under).buffer(4))
            for part in getattr(line, "geoms", [line]):
                if part.geom_type == "LineString" and part.length > (12 if kind == "car" and part.length < line.length - 1 else 1):
                    out.append([kind, int(tags.get("oneway") == "yes"),
                                int(speed) if speed.isdigit() else 30, self.flat(part.coords)])
        return out

    def shrubs(self):
        """Hedges and bushes with a height: ["hedge" | "shrub", height in cm, rings]."""
        heights = {"Haag": ("hedge", 110), "Blokhaag": ("hedge", 90), "Bloeiheesters": ("shrub", 110),
                   "Opgaande Heesters": ("shrub", 170), "Bosplantsoen": ("shrub", 240), "Bodembedekkers": ("shrub", 35),
                   "Vaste planten extensief": ("shrub", 45)}
        found = []
        for f in self.load("city_openbaar-groen0"):
            kind = heights.get(f.get("categorie") or f.get("hoofd_categorie"))
            geometry = (f.get("geo_shape") or {}).get("geometry")
            if kind and geometry:
                shp = transform(self.to_rd.transform, shape(geometry))
                found.append((kind[0], int(f.get("streef_hoogte") or kind[1]), make_valid(shp)))
        # Where the city register has nothing, the national map still tells shrubs from grass.
        known = STRtree([g for *_, g in found]) if found else None
        for f in self.load("bgt_begroeidterreindeel"):
            look = f["properties"].get("plus_fysiek_voorkomen") or f["properties"].get("fysiek_voorkomen")
            size = {"heesters": 120, "struiken": 150, "bosplantsoen": 240, "bodembedekkers": 35, "planten": 45}.get(look)
            if not size:
                continue
            g = make_valid(shape(f["geometry"]))
            if known is not None and len(known.query(g.representative_point(), predicate="intersects")):
                continue
            found.append(("shrub", size, g))
        # Hedges that were surveyed one by one, as an outline or as a line.
        have = STRtree([g for *_, g in found])
        for layer, wide in (("vegetatieobject_vlak", 0), ("vegetatieobject_lijn", .35)):
            for f in self.load(f"bgt_{layer}"):
                if (f["properties"].get("plus_type") or f["properties"].get("type")) != "haag" or f["properties"].get("relatieve_hoogteligging", 0):
                    continue
                g = make_valid(shape(f["geometry"])).buffer(wide, cap_style="flat")
                if not len(have.query(g.representative_point(), predicate="dwithin", distance=.5)):
                    found.append(("hedge", 110, self.open_up(g, 1.2)))
        tree = STRtree([make_valid(shape(f["geometry"])) for f in self.load("bgt_wegdeel")
                        if f["properties"].get("relatieve_hoogteligging", 0) == 0])
        driven = [f["properties"].get("functie") in CAR | {"parkeervlak", "OV-baan"} for f in self.load("bgt_wegdeel") if f["properties"].get("relatieve_hoogteligging", 0) == 0]
        for kind, size, g in found:
            if not self.inside.contains(g.representative_point()):
                continue
            over = tree.query(g, predicate="dwithin", distance=.5)
            if len(over):
                # Half a metre from the kerb of a road, where the pavement slopes up to it.
                g = g.difference(unary_union([tree.geometries[i].buffer(.5) if driven[i] else tree.geometries[i] for i in over]))
            ways = self.ways_to_keep().query(g, predicate="intersects")  # also the paths that only OpenStreetMap knows
            if len(ways):
                g = g.difference(unary_union([self._ways[i] for i in ways]))
            for p in polygons(g.simplify(0.15)):
                if p.area < 0.8:
                    continue
                c = p.representative_point()
                if self.inside.contains(c):
                    self.chunks[self.key(c.x, c.y)]["props"]["shrub"].append(
                        [kind, size, [self.flat(r.coords[:-1]) for r in (p.exterior, *p.interiors)]])

    def parking(self):
        """Parked cars: [x, y, heading in degrees]. Shallow bays along a street hold cars nose to tail, deep ones side by side."""
        bays, roads = [], []
        for f in self.load("bgt_wegdeel"):
            use = f["properties"].get("functie")
            if f["properties"].get("relatieve_hoogteligging", 0) == 0 and (use == "parkeervlak" or use in CAR or use == "woonerf"):
                (bays if use == "parkeervlak" else roads).append(make_valid(shape(f["geometry"])))
        self._cars_off = STRtree([g.buffer(-.2) for g in self.solid])
        near, yards = STRtree(roads), unary_union([y.buffer(1) for y, _ in self.yards()])
        taken, cells = [], defaultdict(list)

        def park(x, y, ux, uy, bay):
            """Put a car of 4.5 by 1.85 m in the bay, unless it sticks out or another one is there."""
            body = Polygon([(x + ux * a - uy * b, y + uy * a + ux * b) for a, b in ((2.25, .92), (2.25, -.92), (-2.25, -.92), (-2.25, .92))])
            c = (int(x // 6), int(y // 6))
            if body.intersection(bay).area < body.area * .86 or yards.intersects(body.centroid) or len(self._cars_off.query(body, predicate="intersects")):
                return False
            if any(body.intersects(taken[k]) for i in (-1, 0, 1) for j in (-1, 0, 1) for k in cells[c[0] + i, c[1] + j]):
                return False
            cells[c].append(len(taken))
            taken.append(body)
            self.add("park", x, y, round(math.degrees(math.atan2(uy, ux))))
            return True

        kinds = {"along": 0, "across": 0}
        for bay in polygons(unary_union([b.buffer(.06) for b in bays])):
            bay = bay.simplify(.1)
            loose = bay.buffer(.25)
            streets = unary_union([roads[k] for k in near.query(bay.buffer(1), predicate="intersects")])
            rim = [] if streets.is_empty else [g for g in getattr(bay.exterior.intersection(streets.buffer(.45)), "geoms", [bay.exterior.intersection(streets.buffer(.45))])
                                               if g.geom_type == "LineString"]
            sides = [(a, b) for g in rim for a, b in zip(g.coords, g.coords[1:]) if math.dist(a, b) > 2]
            if not sides:  # a car park without a mapped lane: along its longest side
                c = list(bay.minimum_rotated_rectangle.exterior.coords)
                sides = [max(zip(c, c[1:]), key=lambda e: math.dist(*e))]
            queue, square = sorted(sides, key=lambda e: -math.dist(*e)), False
            while queue:
                a, b = queue.pop(0)
                length = math.dist(a, b)
                ux, uy = (b[0] - a[0]) / length, (b[1] - a[1]) / length
                mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
                nx, ny = (-uy, ux) if loose.contains(Point(mx - uy * .8, my + ux * .8)) else (uy, -ux)

                def depth(t):
                    x, y = a[0] + ux * t, a[1] + uy * t
                    hit = LineString([(x + nx * .3, y + ny * .3), (x + nx * 16, y + ny * 16)]).intersection(bay)
                    first = min(getattr(hit, "geoms", [hit]), key=lambda g: g.distance(Point(x, y)), default=hit)
                    return first.length + .3 if not first.is_empty else 0
                deep = sorted(depth(length * k / 8) for k in range(1, 8))[3]
                along = deep < 3.9
                if deep < 1.5:
                    continue
                if deep > 12 and not square:
                    # A car park with its own lane: cars stand around the edge, away from the entrance.
                    ring = list(bay.exterior.coords)
                    square, queue = True, [e for e in zip(ring, ring[1:]) if math.dist(*e) > 7 and streets.distance(LineString(e).centroid) > 2]
                    continue
                pitch, inset = (5.9, min(deep / 2, 1.1)) if along else (2.5, 2.45)
                n = int((length + .3) // pitch)
                rows = 1 if along or square or deep < 9.4 else max(1, int(deep // 5))
                for k in range(n):
                    t = length / 2 + (k - (n - 1) / 2) * pitch
                    for r in range(rows):
                        d = inset + r * 5
                        kinds["along" if along else "across"] += park(a[0] + ux * t + nx * d, a[1] + uy * t + ny * d, *((ux, uy) if along else (nx, ny)), loose)
        print(f"parking: {kinds['along']} along the street, {kinds['across']} side by side")

    def cycle_lines(self):
        """The broken white line in the middle of two-way cycle paths: [x, y, heading in degrees]."""
        paths = [make_valid(shape(f["geometry"])) for f in self.load("bgt_wegdeel") if f["properties"].get("functie") == "fietspad"
                 and f["properties"].get("relatieve_hoogteligging", 0) == 0]
        red = unary_union([p.buffer(.05) for p in paths])
        parts = polygons(red)
        tree = STRtree(parts)
        for e in self.load("osm")["elements"]:
            tags = e.get("tags") or {}
            if e["type"] != "way" or tags.get("highway") != "cycleway" or tags.get("oneway") == "yes" or tags.get("bridge"):
                continue
            line = LineString([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]])
            if not self.inside.intersects(line):
                continue
            at = 1.5
            while at < line.length - 1:
                p, q = line.interpolate(at - .5), line.interpolate(at + .5)
                at += 3.5
                ux, uy = q.x - p.x, q.y - p.y
                size = math.hypot(ux, uy) or 1
                ux, uy, x, y = ux / size, uy / size, (p.x + q.x) / 2, (p.y + q.y) / 2
                cross = LineString([(x - uy * 5, y + ux * 5), (x + uy * 5, y - ux * 5)])
                here = [g for k in tree.query(cross, predicate="intersects") for g in getattr(parts[k].intersection(cross), "geoms", [parts[k].intersection(cross)])
                        if g.length > 0 and g.distance(Point(x, y)) < 1.2]
                if not here:
                    continue
                piece = max(here, key=lambda g: g.length)
                if 2.3 < piece.length < 5.5:
                    c = piece.interpolate(.5, normalized=True)
                    if self.inside.contains(c):
                        self.add("dash", c.x, c.y, round(math.degrees(math.atan2(uy, ux))))

    def fences(self):
        """Fences and walls with their measured height: [type, points, cm], and walls with a thickness: [rings, cm]."""
        usual = {"hek": 110, "muur": 90, "geluidsscherm": 300, "kademuur": 30, "damwand": 30}

        def height(line, kind):
            # The laser scan also sees trees and houses, so only believe it within reason.
            tops = [t for t in (self.heights.above(*line.interpolate(k * 1.5).coords[0][:2]) for k in range(int(line.length / 1.5) + 1)) if t == t] if self.heights else []
            low, high = (1.5, 6) if kind == "geluidsscherm" else (.35, 2.4)
            fair = sorted(t for t in tops if low <= t <= high)
            return round(fair[len(fair) // 2] * 100) if len(fair) >= max(1, len(tops) * .4) else usual.get(kind, 110)

        def fence(kind, line, cm=None):
            for part in getattr(line, "geoms", [line]):
                if part.geom_type == "LineString" and part.length > .5:
                    x, y = part.coords[0][:2]
                    self.chunks[self.key(x, y)]["props"]["fence"].append([kind, self.flat(part.coords), cm or height(part, kind)])
        drawn = []
        for f in self.load("bgt_scheiding_lijn"):
            line = shape(f["geometry"]).intersection(self.area).simplify(.1)
            if f["properties"].get("relatieve_hoogteligging", 0) <= 0 and f["properties"].get("type") not in ("kademuur", "damwand"):
                line = self.open_up(line)
                drawn.append(line)
                fence(f["properties"].get("type", "hek"), line)
        around = STRtree(list(self.solid) or [Point(0, 0)])
        for f in self.load("bgt_scheiding_vlak"):
            if f["properties"].get("relatieve_hoogteligging", 0) != 0 or f["properties"].get("type") == "kademuur":
                continue  # quays are drawn with the water
            for p in polygons(self.open_up(make_valid(shape(f["geometry"])).intersection(self.area).simplify(.05).buffer(0))):
                drawn.append(p)
                c = p.representative_point()
                wall = [[self.flat(r.coords[:-1]) for r in (p.exterior, *p.interiors)], height(LineString(p.exterior.coords), f["properties"].get("type"))]
                # A low wall around a patch of green is a planter of concrete: what grows in it makes it look higher from above.
                if p.interiors and sum(Polygon(r).area for r in p.interiors) < 250 and not any(Polygon(r).intersects(self.solid[k]) for r in p.interiors for k in around.query(Polygon(r))):
                    tops = sorted(t for k in range(int(p.exterior.length)) if (t := self.heights.above(*p.exterior.interpolate(k).coords[0][:2], .3)) == t and t > .2) if self.heights else []
                    wall = [wall[0], round(min(max(tops[len(tops) // 5] if tops else .45, .35), .8) * 100), "stone"]
                self.chunks[self.key(c.x, c.y)]["props"]["wall"].append(wall)
        # Dutch school yards are fenced all around, but the national map seldom has all of it.
        for yard, built in self.yards():
            fence("hek", self.open_up(yard.exterior.difference(built.buffer(1)).difference(unary_union([g.buffer(2.5) for g in drawn]))), 130)

    def yards(self):
        """School grounds, with the buildings on them."""
        houses = STRtree(list(self.solid))
        for e in self.load("osm")["elements"]:
            if e["type"] != "way" or (e.get("tags") or {}).get("amenity") != "school" or len(e["geometry"]) < 4:
                continue
            yard = make_valid(Polygon([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]]))
            built = unary_union([self.solid[k] for k in houses.query(yard, predicate="intersects")])
            if yard.geom_type != "Polygon" or not self.inside.contains(yard.centroid) or yard.intersection(built).area > yard.area * .7:
                continue  # only the building itself was drawn
            yield yard, built

    def canals(self):
        """Water between quays lies lower than the street, with a wall down to it: chunk "deep" is [rings, depth in cm, edges
        that are the side of a bridge]. Ponds and ditches with a grass bank are part of the slopes instead."""
        hard = [make_valid(shape(f["geometry"])) for f in self.load("bgt_wegdeel")] + [make_valid(shape(f["geometry"])) for f in self.load("bgt_onbegroeidterreindeel")]
        over = [make_valid(shape(f["geometry"])) for f in self.load("bgt_wegdeel") if f["properties"].get("relatieve_hoogteligging", 0) > 0]
        paved, bridges = STRtree(hard + list(self.solid)), STRtree(over)
        everything = hard + list(self.solid)
        whole, count = unary_union([w.buffer(.02) for w in self.wide if not w.is_empty]), 0
        # A bridge does not make two lakes out of one: what it stands on belongs together, with one level.
        decks = unary_union([g.buffer(.15) for _, g in self.bridge_decks()])
        quays, self.lakes, broad = [], [], decks.buffer(.3)
        parts = polygons(whole)
        sorted_parts = STRtree(parts or [Point(0, 0)])
        for body in polygons(unary_union([whole, decks])):
            water = unary_union([parts[i] for i in sorted_parts.query(body, predicate="intersects")]).intersection(body) if parts else Polygon()
            if water.is_empty:
                continue
            rim = water.boundary.difference(broad)
            beside = [everything[i] for i in paved.query(rim, predicate="dwithin", distance=.8)]
            if not beside or rim.intersection(unary_union(beside).buffer(.8)).length < rim.length * .45 or water.area < 25:
                if water.area > 25:
                    self.lakes.append(body.intersection(unary_union([whole, decks.intersection(body.buffer(-.5))])))
                continue
            quays += polygons(water)
        self.quays = unary_union(quays) if quays else Polygon()
        for water in quays:
            depth = self.water_depth(water)
            minx, miny, maxx, maxy = water.bounds
            for cx in range(int((minx - self.origin[0]) // CHUNK), int((maxx - self.origin[0]) // CHUNK) + 1):
                for cy in range(int((miny - self.origin[1]) // CHUNK), int((maxy - self.origin[1]) // CHUNK) + 1):
                    x, y = self.origin[0] + cx * CHUNK, self.origin[1] + cy * CHUNK
                    if f"{cx},{cy}" not in self.chunks:
                        continue
                    for p in polygons(water.intersection(box(x, y, x + CHUNK, y + CHUNK)).simplify(.08)):
                        rings, sides = [], []
                        for r in (p.exterior, *p.interiors):
                            pts = list(r.coords)
                            rings.append(self.flat(pts[:-1]))
                            for k, (a, b) in enumerate(zip(pts, pts[1:])):
                                mid = Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
                                on_edge = min(abs(mid.x - x), abs(mid.x - x - CHUNK), abs(mid.y - y), abs(mid.y - y - CHUNK)) < .06
                                sides.append(2 if on_edge else int(math.dist(a, b) > 2.2 and len(bridges.query(mid, predicate="dwithin", distance=.5)) > 0))
                        self.chunks[f"{cx},{cy}"].setdefault("deep", []).append([rings, round(depth * 100), sides])
                        count += 1
        print(f"canals: {len(quays)} pieces of water between quays")

    def boats(self):
        """Houseboats, at the berths of the address register: "boat" is x, y, direction, length and width."""
        water, n = STRtree(self.wide), 0
        for f in self.load("bag_ligplaats") or []:
            berth = make_valid(shape(f["geometry"]))
            if berth.area < 12 or not self.inside.contains(berth.centroid):
                continue
            (ax, ay), (bx, by), (cx, cy), *_ = berth.minimum_rotated_rectangle.exterior.coords
            one, two = math.dist((ax, ay), (bx, by)), math.dist((bx, by), (cx, cy))
            long, wide, way = (one, two, math.atan2(by - ay, bx - ax)) if one >= two else (two, one, math.atan2(cy - by, cx - bx))
            long, wide, c = min(long * .95, 32), min(wide * .92, 6), berth.minimum_rotated_rectangle.centroid
            if long < 5 or wide < 2:
                continue
            ux, uy = math.cos(way), math.sin(way)
            hull = Polygon([(c.x + ux * l * long / 2 - uy * w * wide / 2, c.y + uy * l * long / 2 + ux * w * wide / 2) for l, w in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
            around = [self.wide[i] for i in water.query(hull, predicate="intersects")]
            # On land, or under a bridge: the register and the map do not always agree.
            if not around or hull.intersection(unary_union(around)).area < hull.area * .9:
                continue
            self.chunks[self.key(c.x, c.y)]["props"]["boat"].append([round((c.x - self.origin[0]) * 100), round((c.y - self.origin[1]) * 100), round(math.degrees(way)), round(long * 100), round(wide * 100)])
            n += 1
        print(f"houseboats: {n}")

    def floors(self):
        """Level ground of squares with canals, exact to the quay: without the canals and without the slopes."""
        n = CHUNK // 2 + 1
        for key, c in self.chunks.items():
            if "deep" not in c:
                continue
            cx, cy = map(int, key.split(","))
            x, y = self.origin[0] + cx * CHUNK, self.origin[1] + cy * CHUNK
            left = box(x, y, x + CHUNK, y + CHUNK).difference(self.quays)
            if "relief" in c:
                grid = []
                for v in c["relief"]:
                    grid += [0] * (v - 1000) if v >= 1000 else [v]
                g = np.array(grid + [0] * (n * n - len(grid))).reshape(n, n) != 0
                cell = g[:-1, :-1] | g[1:, :-1] | g[:-1, 1:] | g[1:, 1:]
                strips = []
                for j in range(n - 1):
                    i = 0
                    while i < n - 1:
                        if cell[j, i]:
                            k = i
                            while k < n - 1 and cell[j, k]:
                                k += 1
                            strips.append(box(x + i * 2, y + j * 2, x + k * 2, y + j * 2 + 2))
                            i = k
                        i += 1
                if strips:
                    left = left.difference(unary_union(strips))
            c["floor"] = [[self.flat(r.coords[:-1]) for r in (p.exterior, *p.interiors)] for p in polygons(left.simplify(.04))]

    def water_depth(self, water):
        """How far the water lies under the street: what the laser saw of its surface, or the usual metre."""
        if not self.heights:
            return 1.0
        inner, rim, low, high = water.buffer(-1.2), water.buffer(3).difference(water.buffer(.8)), [], []
        minx, miny, maxx, maxy = water.bounds
        for k in range(400):
            x, y = minx + (k * .618034 % 1) * (maxx - minx), miny + (k + .5) / 400 * (maxy - miny)
            p = Point(x, y)
            i, j = int(self.heights.y1 - y), int(x - self.heights.x0)
            if not (0 <= i < self.heights.dtm.shape[0] and 0 <= j < self.heights.dtm.shape[1]):
                continue
            if inner.contains(p):
                v = self.heights.dsm[i * 2:i * 2 + 2, j * 2:j * 2 + 2]
                low += [int(q) for q in v.ravel() if q != -32768]
            elif rim.contains(p) and self.heights.dtm[i, j] != -32768:
                high.append(int(self.heights.dtm[i, j]))
        for d in np.linspace(0, max(rim.length, 1), 60):
            p = water.exterior.interpolate(d % water.exterior.length)
            i, j = int(self.heights.y1 - p.y), int(p.x - self.heights.x0)
            v = self.heights.dtm[max(0, i - 3):i + 4, max(0, j - 3):j + 4]
            high += [int(q) for q in v.ravel() if q != -32768]
        if len(high) < 8:
            return 1.1
        street = float(np.median(high)) / 100
        # Water hardly returns the laser, and what does come back is boats and bridges. The level that the water board keeps is exact.
        known = self.cfg.get("waterLevel")
        if known is not None and .4 <= street - known <= 3:
            return street - known
        seen = street - float(np.percentile(low, 5)) / 100 if len(low) >= 8 else 0
        return min(2.6, seen) if seen > .7 else 1.1

    def tunnel_mouths(self):
        """Where roads for cars go into a tunnel of some length."""
        out = []
        for e in self.load("osm")["elements"]:
            tags = e.get("tags") or {}
            if e["type"] == "way" and tags.get("tunnel") == "yes" and tags.get("highway") in ("motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential") and len(e["geometry"]) > 1:
                line = LineString([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]])
                if line.length > 90:
                    out += [Point(line.coords[0]), Point(line.coords[-1])]
        return out

    def foot_lines(self):
        """Foot and cycle paths on the ground."""
        return [LineString([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]]) for e in self.load("osm")["elements"]
                if e["type"] == "way" and len(e["geometry"]) > 1 and (t := e.get("tags") or {}).get("highway") in ("footway", "path", "cycleway", "pedestrian", "track", "service")
                and not t.get("bridge") and not t.get("tunnel") and t.get("area") != "yes"]

    def slopes(self):
        """Ground that is not level with the streets, per chunk: one height per 2 m in steps of 5 cm; 1000 + n is a run of n zeros."""
        if not self.heights:
            return []
        h, level = relief(self.heights, self.load, self.solid, [p.buffer(14) for p in self.up["near"]], self.quays, self.tunnel_mouths(), self.foot_lines())
        n = CHUNK // 2 + 1
        self.sheets(h)
        self.spans(h)
        decks = self.lift(h, level)
        cells = 0
        for key in list(self.chunks):
            cx, cy = map(int, key.split(","))
            x0, y0 = self.origin[0] + cx * CHUNK, self.origin[1] + cy * CHUNK
            rows, cols = self.heights.y1 - (y0 + np.arange(n) * 2), x0 + np.arange(n) * 2 - self.heights.x0
            grid = np.round(h[np.clip(rows, 0, h.shape[0] - 1)][:, np.clip(cols, 0, h.shape[1] - 1)] / 5).astype(int)
            if not grid.any():
                continue
            cells += int((grid != 0).sum())
            out, zeros = [], 0
            for v in grid.ravel().tolist():
                if v == 0:
                    zeros += 1
                    continue
                if zeros:
                    out.append(1000 + zeros)
                    zeros = 0
                out.append(v)
            self.chunks[key]["relief"] = out
        print(f"relief: {cells * 4 / 1e4:.0f} hectares above or below street level")
        return decks

    def bridge_decks(self):
        """Everything one walks or drives on over water, by what it is paved with."""
        if not hasattr(self, "_decks"):
            water = STRtree([w for w in self.wide if not w.is_empty] or [Point(0, 0)])
            self._decks = [("paving", p) for p in self.planks]
            for f in self.load("bgt_wegdeel"):
                if f["properties"].get("relatieve_hoogteligging", 0) > 0 and not self.on_landmark(f["geometry"]):
                    g = make_valid(shape(f["geometry"]))
                    if len(water.query(g, predicate="dwithin", distance=1.5)):
                        self._decks += [(paving.laid(road_class(f["properties"]), f["properties"]), p) for p in polygons(g)]
        return self._decks

    def flat_ways(self, body):
        """Roads and paths on the ground that touch a bridge."""
        if not hasattr(self, "_flat_ways"):
            self._flat_ways = [f for f in self.load("bgt_wegdeel") if f["properties"].get("relatieve_hoogteligging", 0) == 0]
            self._flat_tree = STRtree([shape(f["geometry"]) for f in self._flat_ways])
        return [self._flat_ways[i] for i in self._flat_tree.query(body, predicate="dwithin", distance=2)]

    def sheets(self, h):
        """The surface of a lake or pond is level. Its bed goes down with the banks, and the water lies in it as a sheet:
        chunk "sheet" is [rings, height in cm]."""
        n = 0
        for lake in self.lakes:
            inside = self.heights.mask(polygons(lake.buffer(-1.5)) or [lake])
            seen = h[inside]
            seen = seen[seen < -15]
            rim = h[self.heights.mask([lake.buffer(2.5)]) & ~self.heights.mask([lake.buffer(.5)])]
            if len(seen) < 6:
                continue  # as high as everything around it: drawn as ground
            level = int(round(min(float(np.percentile(seen, 25)), float(np.percentile(rim, 40)) - 30 if len(rim) else 0)))
            deep = self.heights.mask([lake.buffer(-.4)])
            h[deep] = np.minimum(h[deep], level - 70)
            minx, miny, maxx, maxy = lake.bounds
            for cx in range(int((minx - 3 - self.origin[0]) // CHUNK), int((maxx + 3 - self.origin[0]) // CHUNK) + 1):
                for cy in range(int((miny - 3 - self.origin[1]) // CHUNK), int((maxy + 3 - self.origin[1]) // CHUNK) + 1):
                    x, y = self.origin[0] + cx * CHUNK, self.origin[1] + cy * CHUNK
                    if f"{cx},{cy}" in self.chunks:
                        # A little beyond the bank, so that the shore is where the ground rises out of the water.
                        for p in polygons(lake.buffer(1.2).intersection(box(x, y, x + CHUNK, y + CHUNK)).simplify(.15)):
                            self.chunks[f"{cx},{cy}"].setdefault("sheet", []).append([[self.flat(r.coords[:-1]) for r in (p.exterior, *p.interiors)], level])
            n += 1
        print(f"lakes and ponds with a level surface: {n}")

    def spans(self, h):
        """Bridges are even. The ground below them is not, and a path that is laid over the bed of a pond looks like a crumpled
        rug. So where the ground drops, the bridge becomes a floor of its own: chunk "span" is [paving, rings, plane], where the height
        in cm is plane[0] + (plane[1] x + plane[2] y) / 1000 for x and y in metres, between plane[3] and plane[4]."""
        n, all_decks = 0, self.bridge_decks()
        bank = ~self.heights.mask([p for w in self.wide if not w.is_empty for p in polygons(w.buffer(-1.6))])
        walks = [(e["id"], LineString([self.to_rd.transform(p["lon"], p["lat"]) for p in e["geometry"]]), "bridge" in e["tags"])
                 for e in self.load("osm")["elements"] if e["type"] == "way" and "highway" in (e.get("tags") or {}) and len(e["geometry"]) > 1]
        walk_tree, self.under = STRtree([line for _, line, _ in walks]), defaultdict(list)

        def ground(p):
            return float(h[min(max(int(self.heights.y1 - p.y), 0), h.shape[0] - 1), min(max(int(p.x - self.heights.x0), 0), h.shape[1] - 1)])
        for body in polygons(unary_union([g.buffer(.4) for _, g in all_decks])):
            if body.distance(self.raised) < 1:
                continue  # over a road, see lift()
            spot = self.heights.mask([body.buffer(2.5)])
            if not (np.abs(h[spot]) > 10).any():
                continue
            # Where roads and paths on the ground run onto it. There the two have to meet.
            touching = unary_union([make_valid(shape(f["geometry"])) for f in self.flat_ways(body)] or [Polygon()])
            mouths = [m for m in polygons(touching.buffer(.8).intersection(body.buffer(.8)).buffer(.01)) if m.area > .8]
            if not mouths:
                mouths = [body.boundary.interpolate(k / 8, normalized=True).buffer(1) for k in range(8)]
            box_ = np.array(body.minimum_rotated_rectangle.exterior.coords)
            along = max((box_[1] - box_[0], box_[2] - box_[1]), key=lambda v: float(np.hypot(*v)))
            along = along / np.hypot(*along)
            meet = []
            for m in mouths:
                front = self.heights.mask([p for p in polygons(m.buffer(5).difference(body.buffer(.6)).intersection(touching.buffer(1)))] or [m.buffer(3)])
                z = h[front & bank]
                if len(z):
                    c = np.array(m.centroid.coords[0]) - self.origin
                    meet.append((float(c @ along), float(np.median(z)), m.area))
            if not meet:
                continue
            t, z, weight = (np.array(v) for v in zip(*meet))
            if np.abs(z).max() > 380:
                continue  # a flyover, with room for people underneath
            slope = 0.0
            if t.max() - t.min() > 4:  # one even slope from end to end, in cm per metre
                slope = float(np.clip(np.polyfit(t, z, 1, w=np.sqrt(weight))[0], -12, 12))
            c0 = float(np.average(z - slope * t, weights=weight))
            reach = (np.array(body.exterior.coords) - self.origin) @ along
            low, high = sorted((c0 + slope * float(reach.min()), c0 + slope * float(reach.max())))
            plane = [round(c0), round(float(along[0]) * slope * 1000), round(float(along[1]) * slope * 1000), round(low), round(high)]

            def deck(rows, cols):
                xy = np.stack([cols + self.heights.x0 + .5, self.heights.y1 - rows - .5], 1)
                return xy, np.clip(c0 + slope * ((xy - self.origin) @ along), low, high)
            rows, cols = np.nonzero(self.heights.mask([body.buffer(.8)]))
            h[rows, cols] = np.minimum(h[rows, cols], deck(rows, cols)[1] - 4)  # the ground does not stick out through it
            # The land comes up or down to meet it: all the way at the bridge, not at all 9 metres off.
            mouth = unary_union(mouths)
            rows, cols = np.nonzero(self.heights.mask(polygons(mouth.buffer(9))))
            if len(rows):
                xy, level = deck(rows, cols)
                spots = points(xy)
                off = distance(spots, mouth)
                keep = (off < 3) | bank[rows, cols]
                pull = np.clip(1.35 - off / 6.7, 0, 1) * keep
                h[rows, cols] = np.round(h[rows, cols] * (1 - pull) + (level - 2) * pull)
            # Wherever a path walks onto it there is no step, also where the register has no paving. What goes on far below passes under it.
            on = []
            for i in walk_tree.query(body, predicate="intersects"):
                way, line, is_bridge = walks[i]
                edge = line.intersection(body.exterior)
                ends = [(c, [q for d in (-3.5, 3.5) if not body.covers(q := line.interpolate(min(max(line.project(c) + d, 0), line.length)))])
                        for c in getattr(edge, "geoms", [edge]) if c.geom_type == "Point"]
                lower = [deck(*np.array([[self.heights.y1 - c.y - .5], [c.x - self.heights.x0 - .5]]))[1][0] - ground(q) for c, out in ends for q in out]
                if lower and min(lower) > 150 and not is_bridge:
                    self.under[way].append(body.buffer(.8))
                else:
                    on += [c for c, _ in ends]
            if on:
                on = unary_union(on)
                rows, cols = np.nonzero(self.heights.mask(polygons(on.buffer(3))))
                if len(rows):
                    xy, level = deck(rows, cols)
                    pull = np.clip(1.6 - distance(points(xy), on) / 1.8, 0, 1)
                    h[rows, cols] = np.round(h[rows, cols] * (1 - pull) + (level - 2) * pull)
            for kind, g in all_decks:
                if not g.intersects(body):
                    continue
                minx, miny, maxx, maxy = g.bounds
                for cx in range(int((minx - self.origin[0]) // CHUNK), int((maxx - self.origin[0]) // CHUNK) + 1):
                    for cy in range(int((miny - self.origin[1]) // CHUNK), int((maxy - self.origin[1]) // CHUNK) + 1):
                        x, y = self.origin[0] + cx * CHUNK, self.origin[1] + cy * CHUNK
                        if f"{cx},{cy}" in self.chunks:
                            for p in polygons(g.intersection(box(x, y, x + CHUNK, y + CHUNK)).simplify(.05)):
                                self.chunks[f"{cx},{cy}"].setdefault("span", []).append([kind, [self.flat(r.coords[:-1]) for r in (p.exterior, *p.interiors)], plane])
            n += 1
        print(f"bridges with a floor of their own: {n}; paths that pass below one: {len(self.under)}")

    def find_landmarks(self):
        """Landmarks that only have a name get their place from OpenStreetMap."""
        for l in self.cfg.get("landmarks", []):
            if "lonlat" in l:
                l["at"] = self.to_rd.transform(*l.pop("lonlat"))
            if "at" in l:
                continue
            spots = []
            for e in self.load("osm")["elements"] + (self.load("osm_places") or {"elements": []})["elements"]:
                if l.get("osm", l["name"]) == (e.get("tags") or {}).get("name") and "highway" not in e["tags"]:
                    g = [e] if "lon" in e else [e["center"]] if "center" in e else e.get("geometry") or []
                    if g:
                        x, y = zip(*[self.to_rd.transform(p["lon"], p["lat"]) for p in g])
                        spots.append((sum(x) / len(x), sum(y) / len(y)))
            spots = [q for q in spots if self.inside.contains(Point(q))]
            if spots:
                l["at"] = spots[0]
            else:
                print(f"landmark {l['name']} was not found")
        self.cfg["landmarks"] = [l for l in self.cfg.get("landmarks", []) if "at" in l]

    def run(self):
        path = self.raw / "heights.npz"
        self.heights = Heights(self.raw) if path.exists() else None
        self.flyovers()
        self.ground()
        count = self.buildings()
        self.passages()
        opened = unary_union(self.pass_ways) if self.pass_ways else Point(0, 0)
        self.hollows()
        bare = {i: unary_union(polygons(g.difference(unary_union(self.hollow[i])))) if i in self.hollow else g for i, g in self.footprints.items()}
        self.solid = [unary_union(polygons(g.difference(opened))) if self.pass_ways and len(self.pass_tree.query(g, predicate="intersects")) else g for g in bare.values() if g.area > 0]
        self.street_names = {}
        self.addresses()
        self.fronts()
        known = layouts(ROOT / "regions" / f"{self.cfg['id']}.looks.json")
        self.hollows_seen((known[1], known[0]))
        self.places()
        agree(self.chunks, self.origin, self.load("osm")["elements"] + (self.load("osm_places") or {"elements": []})["elements"], self.to_rd.transform)
        shades = self.colours()
        self.props()
        self.fences()
        self.gardens()
        clear_fronts(self.chunks)
        self.canals()
        self.boats()
        decks = self.slopes()
        self.floors()
        self.cycle_lines()
        self.shrubs()
        self.corners()
        self.parking()
        self.edges()
        self.covers()
        self.stoops()
        self.doors()
        if self.heights:
            measure(self.chunks, self.raw, self.heights, self.origin)
            carports(self.chunks, self.origin, self.raw, self.heights, self.key, seen(self.cfg))
        nets(self.chunks, self.raw, self.heights, self.origin, self.key, self.cfg.get("nets", []))
        listed(self.chunks, self.raw, self.origin)
        stations(self.chunks, self.origin, self.load("osm")["elements"] + (self.load("osm_places") or {"elements": []})["elements"], self.to_rd.transform, self.heights)
        self.fit_trees()
        self.yards_seen()
        self.toys()
        pitches(self.chunks, self.origin, self.load("osm")["elements"] + (self.load("osm_places") or {"elements": []})["elements"], self.to_rd.transform, self.raw, self.key, self.inside.contains)
        self.terraces()
        self.stops()
        print("kept clear:", dict(self.moved))
        self.find_landmarks()
        ways = self.network()
        gates(self.chunks, ways, CHUNK)
        world = {
            "id": self.cfg["id"], "name": self.cfg["name"], "shortName": self.cfg.get("shortName", self.cfg["name"]), "city": self.cfg.get("cityAdapter", ""),
            "origin": self.origin, "center": self.to_rd.transform(*self.origin, direction="INVERSE"), "chunkSize": CHUNK, "groundOrder": GROUND,
            "outline": [self.flat(p.exterior.simplify(1).coords) for p in polygons(self.area)],
            "neighbourhoods": [{"name": n["name"], "rings": [self.flat(p.exterior.simplify(2).coords)
                                for p in polygons(shape(n["geometry"]))]} for n in self.neighbourhoods],
            "places": self.place_count, "landmarks": [{**l, "at": self.local(l["at"]), "footprint": [self.local(p) for p in l.get("footprint", [])],
                           **({"front": [*self.local(l["front"][:2]), *self.local(l["front"][2:])]} if "front" in l else {}),
                           **({"faces": [{**f, "at": [*self.local(f["at"][:2]), *self.local(f["at"][2:])]} for f in l["faces"]]} if "faces" in l else {})}
                          for l in self.cfg.get("landmarks", [])],
            "names": list(self.street_names), "palette": shades, "styles": list(self.styles.values()), "layouts": list(self.layouts.values()), "decks": decks, "ways": ways, "chunks": self.chunks}
        out = ROOT / "data" / "regions" / self.cfg["id"]
        out.mkdir(parents=True, exist_ok=True)

        def packed(value):
            return gzip.compress(json.dumps(value, separators=(",", ":")).encode(), 9, mtime=0)
        print(f"corners left out: {lean(self.chunks)}; roads without walkers: {no_walking(ways, self.load('osm')['elements'], self.to_rd.transform, self.origin)}")
        blob = packed(world)
        (out / "world.json.gz").write_bytes(blob)
        totals = defaultdict(int)
        for c in self.chunks.values():
            for kind, items in c["props"].items():
                totals[kind] += len(items)
        print(f"{count} buildings, {len(self.chunks)} chunks, {len(world['ways'])} ways, {len(decks)} raised pieces, props {dict(totals)}")
        for part in ("ground", "buildings", "props"):
            print(f"  {part}: {len(packed([c[part] for c in self.chunks.values()])) / 1e6:.2f} MB")
        print(f"world.json.gz: {len(blob) / 1e6:.2f} MB")


if __name__ == "__main__":
    Builder(json.loads(Path(sys.argv[1]).read_text())).run()
