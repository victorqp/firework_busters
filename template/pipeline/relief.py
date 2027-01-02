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


def pits(out, marked):
    """Holes of less than 150 square metres that the map knows nothing about are no holes: the scan of the bare ground drops
    through a planter or a light well into the garage below."""
    low, n = (out < -60) & ~marked, 0
    seen = np.zeros_like(low)
    for i, j in zip(*np.nonzero(low)):
        if seen[i, j]:
            continue
        seen[i, j], part = True, [(i, j)]
        for a, b in part:
            for u, v in ((a - 1, b), (a + 1, b), (a, b - 1), (a, b + 1)):
                if 0 <= u < low.shape[0] and 0 <= v < low.shape[1] and low[u, v] and not seen[u, v]:
                    seen[u, v] = True
                    part.append((u, v))
        rows, cols = (np.array(q) for q in zip(*part))
        r0, r1, c0, c1 = rows.min() - 3, rows.max() + 4, cols.min() - 3, cols.max() + 4
        # A ditch is long; a pit is about as long as it is wide.
        if len(part) < 150 and max(r1 - r0, c1 - c0) < 2.5 * min(r1 - r0, c1 - c0) and not marked[max(0, r0):r1, max(0, c0):c1].any():
            box = out[max(0, r0):r1, max(0, c0):c1]
            box[box < 0] = 0
            n += 1
    print(f"holes that are none: {n}")
    return out


def even_paths(h, out, fixed, paths):
    """No path is steeper than it was measured. The streets are level in the game, so where a path comes down from a dike or a
    mound to one of them, the difference is spread over as much of the path as it takes."""
    total, weight, most = (np.zeros(out.shape, np.float32) for _ in range(3))
    reach = 6
    di, dj = np.mgrid[-reach:reach + 1, -reach:reach + 1]
    far = np.hypot(di, dj)
    kernel = np.clip(1.25 - far / 5, 0, 1)
    di, dj, kernel = di[kernel > 0], dj[kernel > 0], kernel[kernel > 0]
    changed = 0
    for line in paths:
        n = max(2, int(line.length) + 1)
        xy = np.array([line.interpolate(k / (n - 1), normalized=True).coords[0][:2] for k in range(n)])
        i, j = (h.y1 - xy[:, 1]).astype(int), (xy[:, 0] - h.x0).astype(int)
        ok = (i >= reach) & (j >= reach) & (i < out.shape[0] - reach) & (j < out.shape[1] - reach)
        if ok.sum() < 3:
            continue
        i, j = i[ok], j[ok]
        now, step = out[i, j].astype(float), line.length / (n - 1)
        real = h.dtm[i, j].astype(float)
        real = np.where(real < -20000, np.nan, real)
        # Measured over six metres, so that one odd value is no slope.
        k = np.arange(len(i))
        a, b = np.maximum(k - 3, 0), np.minimum(k + 3, len(i) - 1)
        slope = np.nan_to_num(np.abs(real[b] - real[a]) / np.maximum((b - a) * step, 1), nan=0)
        most_up = (np.maximum(6.0, slope + 2.5)) * step  # cm per sample
        still = fixed[i, j]
        want = now.copy()
        for _ in range(3):
            for order in (range(1, len(want)), range(len(want) - 2, -1, -1)):
                for q in order:
                    p = q - 1 if order.step == 1 else q + 1
                    if not still[q]:
                        want[q] = min(max(want[q], want[p] - most_up[q]), want[p] + most_up[q])
        delta = np.where(still, 0, want - now)
        if np.abs(delta).max() < 4:
            continue
        changed += 1
        for q in np.nonzero(np.abs(delta) >= 1)[0]:
            u, v = i[q] + di, j[q] + dj
            total[u, v] += kernel * delta[q]
            weight[u, v] += kernel
            most[u, v] = np.maximum(most[u, v], kernel)
    move = np.where(weight > 0, total / np.maximum(weight, 1e-6), 0) * most
    out = np.where(fixed, out, out + move)
    print(f"paths made as even as they are: {changed}")
    return out


def relief(h, load, buildings, ramps, quays=None, mouths=(), paths=()):
    """Height of the ground relative to the streets in centimetres, 0 for streets, houses and flat ground, and the level of the
    streets everywhere. Within `ramps`, the paths up to a bridge, the ground counts as it was measured.
    `mouths` are the places where a road goes into a tunnel."""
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
    # How high the streets lie is told by the streets. A yard counts only where it lies about as high: one on the roof of a
    # garage would lift the level, and everything around it would become a pit.
    ways = known & h.mask(make_valid(shape(f["geometry"])) for f in load("bgt_wegdeel") if f["properties"].get("relatieve_hoogteligging", 0) == 0)
    about = spread(ground, ways, 14)
    for r in (40, 110):
        about = np.where(np.isnan(about), spread(ground, ways, r), about)
    odd = np.abs(ground - np.nan_to_num(about, nan=0)) > 120
    # The level of the streets nearby is zero; far from any street the surroundings as a whole.
    streets = roads | flat
    # A road that dives into a tunnel is no measure for what lies beside it, or the quay above it would be a hill.
    sunk = np.zeros_like(roads)
    if len(mouths):
        near = h.mask([p.buffer(230) for p in mouths])
        for _ in range(2):
            wide = spread(ground, known & (streets | paved) & ~sunk, 30)
            sunk = near & streets & known & ~np.isnan(wide) & (ground < np.nan_to_num(wide) - 110)
    even = known & streets & ~sunk & ~(odd & ~ways)
    level = spread(ground, even, 14)
    for r in (40, 110):
        level = np.where(np.isnan(level), spread(ground, even, r), level)
    level = blur(np.where(np.isnan(level), np.nanmedian(ground[known]), level).astype(np.float32), 5)
    if quays is not None and not quays.is_empty:
        streets |= h.mask([quays.buffer(3)])  # canals get walls of their own
    climb = h.mask(ramps) if len(ramps) else np.zeros_like(roads)
    streets &= ~(climb & ~roads)
    # Earth that was piled up against a wall: there the ground is high right up to the wall, and so is what is paved on top of it.
    lush = h.mask(make_valid(shape(f["geometry"])) for f in load("bgt_begroeidterreindeel") if f["properties"].get("relatieve_hoogteligging", 0) == 0)
    piled = lush & known & (ground - level > 200)
    piled = blur(piled.astype(np.float32), 2) > .12
    inner = h.mask(g.buffer(-.3) for g in buildings)
    streets &= ~(piled & (np.nan_to_num(filled) - level > 150) & ~roads)
    houses &= ~piled | inner
    fixed = streets | houses
    out = np.where(fixed | np.isnan(filled), 0, filled - level).astype(np.float32)
    # Small differences are not worth the triangles; fade in from 35 to 65 cm.
    rough = blur(out, 1)
    # A mound of earth may lie against a wall; grass and bushes are as high as they were measured.
    green = h.mask(make_valid(shape(f["geometry"])) for f in load("bgt_begroeidterreindeel") if f["properties"].get("relatieve_hoogteligging", 0) == 0)
    away = np.maximum(away, np.clip((rough - 90) / 60, 0, 1) * np.maximum(blur(green.astype(np.float32), 1), piled))
    show = np.clip((np.abs(blur(np.abs(rough), 2)) - 35) / 30, 0, 1)
    # What the map itself calls a slope or a ditch always counts.
    marked = h.mask(make_valid(shape(f["geometry"])).buffer(1) for layer in ("bgt_begroeidterreindeel", "bgt_onbegroeidterreindeel", "bgt_ondersteunendwegdeel", "bgt_waterdeel")
                    for f in load(layer) if str(f["properties"].get("op_talud")).lower() == "true" or str(f["properties"].get("type", "")).startswith("greppel"))
    show = np.maximum(show * away, blur(marked.astype(np.float32), 1))
    show = np.maximum(show, blur(climb.astype(np.float32), 3))
    out = pits(np.where(fixed, 0, np.where(marked | climb, out, rough) * show), marked | h.mask(make_valid(shape(f["geometry"])).buffer(2) for f in load("bgt_waterdeel")))
    out = even_paths(h, out, fixed, paths)
    return np.clip(np.round(np.where(np.abs(out) < 4, 0, out)), -600, 900).astype(np.int16), level
