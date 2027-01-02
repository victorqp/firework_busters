"""See in the national aerial photo what colour every piece of paving has.

The map often only says "open" (bricks or slabs) or "closed" (asphalt or concrete) paving. The colour tells red clay
brick from grey slabs, and a red cycle path from a black one.

Usage: python surfaces.py regions/<region>.json   -> data/raw/<id>/surfaces.json: {id: [red, green, blue, pixels]}
"""
import io
import json
import math
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from shapely.geometry import shape

from facades import fetch
from looks import hsv
from roofs import WMS

ROOT = Path(__file__).resolve().parents[2]
SIZE, PX = 250, 4  # metres per tile, pixels per metre


def main():
    region = json.loads(Path(sys.argv[1]).read_text())["id"]
    raw = ROOT / "data" / "raw" / region
    tiles = defaultdict(list)
    for layer in ("wegdeel", "ondersteunendwegdeel", "onbegroeidterreindeel"):
        for f in json.loads((raw / f"bgt_{layer}.json").read_text()):
            p = f["properties"]
            look = p.get("plus_fysiek_voorkomen") or p.get("fysiek_voorkomen")
            if p.get("relatieve_hoogteligging", 0) or look in ("erf", "groenvoorziening", "zand", None):
                continue
            g = shape(f["geometry"]).buffer(-.35)  # away from the kerb and what grows over it
            for part in getattr(g, "geoms", [g]):
                if part.area > 1.5:
                    a, b, c, d = part.bounds
                    for i in range(math.floor(a / SIZE), math.floor(c / SIZE) + 1):
                        for j in range(math.floor(b / SIZE), math.floor(d / SIZE) + 1):
                            tiles[i, j].append((f["id"], part))

    def look(item):
        (i, j), parts = item
        x0, y1 = i * SIZE, (j + 1) * SIZE
        n = SIZE * PX
        img = np.asarray(Image.open(io.BytesIO(fetch(f"{WMS}{x0},{y1 - SIZE},{x0 + SIZE},{y1}"))).convert("RGB"))
        out = []
        for key, g in parts:
            a, b, c, d = g.bounds
            u0, v0 = max(0, int((a - x0) * PX)), max(0, int((y1 - d) * PX))
            u1, v1 = min(n, int((c - x0) * PX) + 2), min(n, int((y1 - b) * PX) + 2)
            if u1 <= u0 or v1 <= v0:
                continue
            m = Image.new("1", (u1 - u0, v1 - v0))
            draw = ImageDraw.Draw(m)
            draw.polygon([((x - x0) * PX - u0, (y1 - y) * PX - v0) for x, y, *_ in g.exterior.coords], fill=1)
            for h in g.interiors:
                draw.polygon([((x - x0) * PX - u0, (y1 - y) * PX - v0) for x, y, *_ in h.coords], fill=0)
            pix = img[v0:v1, u0:u1][np.asarray(m)]
            if len(pix):
                h, s, v = hsv(pix)
                out.append((key, pix[(v > .22) & (v < .97) & ~((h > 62) & (h < 170) & (s > .1))]))  # no deep shade, no tree tops
        return out
    found = defaultdict(list)
    with ThreadPoolExecutor(4) as pool:
        for part in pool.map(look, tiles.items()):
            for key, pix in part:
                if len(pix):
                    found[key].append(pix)
    result = {}
    for key, parts in found.items():
        pix = np.concatenate(parts)
        # Between high buildings most of a square lies in the shade, where everything looks blue: what the sun shines on counts.
        lit = pix[pix.mean(1) > 105]
        pix = lit if len(lit) >= max(60, len(pix) * .08) else pix
        if len(pix) >= 12:
            result[key] = [*(int(v) for v in np.median(pix, 0)), len(pix)]
    (raw / "surfaces.json").write_text(json.dumps(result))
    print(f"colour seen of {len(result)} pieces of paving in {len(tiles)} tiles")


if __name__ == "__main__":
    main()
