"""Hills, slopes and ditches: how far the ground lies above or below the streets around it.

The game keeps streets and houses on one level. What stands out from that, such as a mound in a park,
a grass bank or a ditch, comes from the national height data as a grid with one value per metre.
"""
import json

import numpy as np
from PIL import Image, ImageDraw
from shapely import make_valid
from shapely.geometry import shape
from shapely.ops import unary_union

NONE = -32768
CAR = {"rijbaan lokale weg", "rijbaan regionale weg", "rijbaan autoweg", "rijbaan autosnelweg", "parkeervlak",
       "OV-baan", "inrit", "woonerf", "overweg", "spoorbaan"}


def blur(a, r):
    """Three box blurs, which comes close to a Gaussian."""
    for axis in (0, 1, 0, 1, 0, 1):
        pad = [(r + 1, r) if k == axis else (0, 0) for k in (0, 1)]
        c = np.cumsum(np.pad(a, pad, mode="edge"), axis=axis, dtype=np.float64)
        n = a.shape[axis]
        hi, lo = np.arange(2 * r + 1, 2 * r + 1 + n), np.arange(0, n)
        a = ((np.take(c, hi, axis) - np.take(c, lo, axis)) / (2 * r + 1)).astype(np.float32)
    return a


def spread(a, known, r):
    """Smooth average of the known values, also where nothing is known."""
    w = blur(known.astype(np.float32), r)
    return np.where(w > 1e-4, blur(np.where(known, a, 0).astype(np.float32), r) / np.maximum(w, 1e-4), np.nan)


class Heights:
    def __init__(self, raw):
        d = np.load(raw / "heights.npz")
        self.dtm, self.dsm, self.x0, self.y1 = d["dtm"], d["dsm"], int(d["x0"]), int(d["y1"])
        self.shape = self.dtm.shape

    def mask(self, geoms):
        im = Image.new("1", (self.shape[1], self.shape[0]))
        draw = ImageDraw.Draw(im)
        for g in geoms:
            for p in getattr(g, "geoms", [g]):
                if p.geom_type != "Polygon" or p.is_empty:
                    continue
                draw.polygon([(x - self.x0 - .5, self.y1 - y - .5) for x, y, *_ in p.exterior.coords], fill=1)
                for hole in p.interiors:
                    draw.polygon([(x - self.x0 - .5, self.y1 - y - .5) for x, y, *_ in hole.coords], fill=0)
        return np.asarray(im).copy()

    def above(self, x, y, r=0.6):
        """How high something stands above the bare ground around a point, in metres; NaN when unknown."""
        i, j = int((self.y1 - y) * 2), int((x - self.x0) * 2)
        k = max(1, round(r * 2))
        top = self.dsm[max(0, i - k):i + k + 1, max(0, j - k):j + k + 1]
        g = self.dtm[max(0, i // 2 - 3):i // 2 + 4, max(0, j // 2 - 3):j // 2 + 4]
        if not (top != NONE).any() or not (g != NONE).any():
            return float("nan")
        return (float(top[top != NONE].max()) - float(np.median(g[g != NONE]))) / 100


def relief(h, load, buildings, decks, quays=None):
    """Height of the ground relative to the streets in centimetres, 0 for streets, houses and flat ground."""
    known = h.dtm != NONE
    ground = np.where(known, h.dtm, 0).astype(np.float32)
    filled = np.where(known, ground, spread(ground, known, 2))
    filled = np.where(np.isnan(filled), spread(ground, known, 12), filled)
    roads = h.mask(make_valid(shape(f["geometry"])) for f in load("bgt_wegdeel")
                   if f["properties"].get("functie") in CAR and f["properties"].get("relatieve_hoogteligging", 0) == 0)
    houses = h.mask(g.buffer(1.2) for g in buildings)
    # Squares and pavements beside a building are as level as its front door, also when they lie higher than the road,
    # such as a square on top of a car park. So they count as streets, and slopes only begin some way off.
    beside = h.mask(g.buffer(14) for g in buildings)
    paved = h.mask(make_valid(shape(f["geometry"])) for layer in ("bgt_wegdeel", "bgt_onbegroeidterreindeel") for f in load(layer)
                   if f["properties"].get("relatieve_hoogteligging", 0) == 0 and f["properties"].get("fysiek_voorkomen") not in ("zand", "onverhard"))
    away = np.clip(1.15 - 1.3 * blur(h.mask(g.buffer(6) for g in buildings).astype(np.float32), 2), 0, 1)
    flat = paved & beside
    # The level of the streets nearby is zero; far from any street the surroundings as a whole.
    streets = roads | flat
    level = spread(ground, known & streets, 14)
    for r in (40, 110):
        level = np.where(np.isnan(level), spread(ground, known & streets, r), level)
    level = blur(np.where(np.isnan(level), np.nanmedian(ground[known]), level).astype(np.float32), 5)
    if quays is not None and not quays.is_empty:
        streets |= h.mask([quays.buffer(3)])  # canals get walls of their own
    fixed = streets | houses | h.mask(d.buffer(3) for d in decks)
    out = np.where(fixed | np.isnan(filled), 0, filled - level).astype(np.float32)
    # Small differences are not worth the triangles; fade in from 35 to 65 cm.
    rough = blur(out, 1)
    show = np.clip((np.abs(blur(np.abs(rough), 2)) - 35) / 30, 0, 1)
    # What the map itself calls a slope or a ditch always counts.
    marked = h.mask(make_valid(shape(f["geometry"])).buffer(1) for layer in ("bgt_begroeidterreindeel", "bgt_onbegroeidterreindeel", "bgt_ondersteunendwegdeel", "bgt_waterdeel")
                    for f in load(layer) if str(f["properties"].get("op_talud")).lower() == "true" or str(f["properties"].get("type", "")).startswith("greppel"))
    show = np.maximum(show * away, blur(marked.astype(np.float32), 1))
    out = np.where(fixed, 0, np.where(marked, out, rough) * show)
    return np.clip(np.round(np.where(np.abs(out) < 4, 0, out)), -600, 900).astype(np.int16)
