"""One building tells one story. The register of addresses knows the use of every unit but no names, and calls child care,
church halls and restaurants all "meeting"; OpenStreetMap knows what a building is and how it is called. Where OpenStreetMap
draws a school, church, theatre or the like, that is what the building is, and nameless fronts of another kind go.
"""
import re

from shapely import STRtree
from shapely.geometry import MultiPoint, Point, Polygon

# What OpenStreetMap calls it -> the kind of front that belongs there, and the use in world.json.
PUBLIC = {"school": ("school", 4), "kindergarten": ("school", 4), "childcare": ("school", 4), "college": ("school", 4), "university": ("school", 4),
          "hospital": ("care", 7), "clinic": ("care", 7), "nursing_home": ("care", 7), "place_of_worship": ("culture", None), "fire_station": ("office", 2),
          "police": ("office", 2), "townhall": ("office", 2), "library": ("culture", 6), "theatre": ("culture", 6), "community_centre": ("culture", 6)}
FOOD = {"restaurant", "fast_food", "food_court", "cafe", "bar", "pub", "nightclub"}
GUESSED = {3}  # what build.py makes of a large building that the register says nothing about


def agree(chunks, origin, elements, transform):
    """Returns how many buildings got another use and how many fronts were taken away."""
    grounds, points, food, seen = [], [], [], set()
    for e in elements:
        tags = e.get("tags") or {}
        kind = PUBLIC.get(tags.get("amenity"))
        if (e["type"], e["id"]) in seen or not (kind or tags.get("amenity") in FOOD):
            continue
        ring = e.get("geometry") or []
        if len(ring) > 3:
            shape = Polygon([transform(p["lon"], p["lat"]) for p in ring]).buffer(0)
        elif "lon" in e or "center" in e:
            at = e if "lon" in e else e["center"]
            shape = Point(transform(at["lon"], at["lat"]))
        else:
            continue
        seen.add((e["type"], e["id"]))
        if not kind:
            food.append(shape.centroid)
        elif shape.geom_type == "Point":
            points.append((shape, kind))
        else:
            grounds.append((shape, kind))
    near, known = STRtree([g for g, _ in grounds]), STRtree(points and [p for p, _ in points])
    eat, used, gone = STRtree(food), 0, 0
    for c in chunks.values():
        for b in c["buildings"]:
            hull = MultiPoint([((b["o"][0] + b["v"][i]) / 100 + origin[0], (b["o"][1] + b["v"][i + 1]) / 100 + origin[1]) for i in range(0, len(b["v"]), 3)]).convex_hull
            if hull.area < 30:
                continue
            on = sorted((grounds[i] for i in near.query(hull, predicate="intersects") if grounds[i][0].intersection(hull).area > .6 * hull.area), key=lambda g: g[0].area)
            inside = [points[i] for i in known.query(hull, predicate="contains")]
            if on and on[0][1][1] is not None and b.get("t", 0) in GUESSED:
                b["t"] = on[0][1][1]
                used += 1
            kinds = {k for _, (k, _) in on[:1] + inside}
            keep = []
            for p in b.get("p") or []:
                at = Point(p[1] / 100 + origin[0], p[2] / 100 + origin[1])
                eats = p[4] == "food" and not len(eat.query(at, predicate="dwithin", distance=14))
                if not p[5] and (eats or kinds and p[4] not in kinds):
                    gone += 1
                else:
                    keep.append(p)
            if "p" in b:
                b["p"] = keep
    print(f"uses compared: {used} buildings are what OpenStreetMap says, {gone} nameless fronts taken away")
    return used, gone


MEET = "bijeenkomst"  # where people eat, drink or gather
TRADE = ("winkel", MEET, "logies", "kantoor", "gezondheid", "sport", "industrie")


class Addresses:
    """Where the register has an address, to look twice at a shop that is noted far from its own."""
    FAR, LOST = 25, 150  # metres: further than the second neither of the two can be trusted

    def __init__(self, units, buildings):
        self.at, self.points, self.use, self.buildings, self.near = {}, [], [], buildings, STRtree(buildings)
        for f in units:
            p = f["properties"]
            if any(w in (p.get("status") or "").lower() for w in ("ingetrokken", "niet gerealiseerd")):
                continue
            spot, use = Point(f["geometry"]["coordinates"][:2]), p.get("gebruiksdoel") or ""
            key = (p.get("openbare_ruimte_naam") or "").lower(), str(p.get("huisnummer"))
            self.at.setdefault(key, []).append(((p.get("huisletter") or "").lower(), spot, use))
            self.points.append(spot)
            self.use.append(use)
        self.units = STRtree(self.points)
        self.moved = []

    def settle(self, spot, tags, kind, others):
        """The place on the map, unless it cannot be right and the address can. An address is often one point for a whole
        shopping centre or campus, so the map wins when in doubt: three shops with one address do not stand on top of each other."""
        number = re.match(r"\s*(\d+)\s*([a-z]?)", (tags.get("addr:housenumber") or "").lower())
        found = self.at.get(((tags.get("addr:street") or "").lower(), number[1])) if number else None
        if not found:
            return spot
        _, home, use = min(found, key=lambda u: (u[0] != number[2], u[1].distance(spot)))
        if not self.FAR < home.distance(spot) < self.LOST or not any(t in use for t in TRADE):
            return spot
        close = list(self.near.query(spot, predicate="dwithin", distance=9))
        if any(self.buildings[i].buffer(1).contains(home) for i in close):
            return spot
        here = [self.use[i] for i in self.units.query(spot, predicate="dwithin", distance=12)]
        homes = here and not any(t in u for u in here for t in TRADE)
        eats = kind in ("food", "bar", "cafe") and MEET in use and here and not any(MEET in u for u in here)
        if (not close or homes or eats) and not any(o.distance(home) < 7 for o in others):
            self.moved.append((tags.get("name", ""), round(home.distance(spot))))
            return home
        return spot
