"""Sample each building's roof colours from the national aerial photo.

Usage: python roofs.py regions/<region>.json   -> data/raw/<id>/roofs.json
"""
import gzip
import io
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from facades import fetch
from looks import hsv, main_colour

ROOT = Path(__file__).resolve().parents[2]
WMS = ("https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0?service=WMS&version=1.3.0&request=GetMap&layers=Actueel_orthoHR"
       "&styles=&crs=EPSG:28992&width=1000&height=1000&format=image/jpeg&bbox=")
SIZE, PX = 250, 4  # metres per tile, pixels per metre


def main():
    region = json.loads(Path(sys.argv[1]).read_text())["id"]
    world = json.loads(gzip.decompress((ROOT / "data" / "regions" / region / "world.json.gz").read_bytes()))
    ox, oy = world["origin"]

    def chunk_roofs(item):
        name, chunk = item
        if not chunk["buildings"]:
            return {}
        i, j = map(int, name.split(","))
        # A margin around the chunk, because buildings stick out.
        x0, y0 = i * SIZE - 25, j * SIZE - 25
        size = SIZE + 50
        url = WMS.replace("width=1000&height=1000", f"width={size * PX}&height={size * PX}")
        img = np.asarray(Image.open(io.BytesIO(fetch(f"{url}{ox + x0},{oy + y0},{ox + x0 + size},{oy + y0 + size}"))).convert("RGB"))
        out = {}
        for b in chunk["buildings"]:
            pts = [((b["o"][0] + b["v"][k]) / 100, (b["o"][1] + b["v"][k + 1]) / 100, b["v"][k + 2] / 100) for k in range(0, len(b["v"]), 3)]
            masks = {}
            for kind in ("flat", "slope"):
                m = Image.new("1", (size * PX, size * PX))
                d = ImageDraw.Draw(m)
                for face in b["r"]:
                    p = [pts[k] for k in face[0]]
                    level = max(q[2] for q in p) - min(q[2] for q in p) < 0.4
                    if level == (kind == "flat"):
                        d.polygon([((q[0] - x0) * PX, (y0 + size - q[1]) * PX) for q in p], fill=1)
                masks[kind] = np.asarray(m)
            found = {}
            for kind, m in masks.items():
                pix = img[m].astype(float)
                if len(pix) < 40:
                    continue
                h, s, v = hsv(pix)
                panel = (h > 195) & (h < 260) & (s > 0.2) & (v < 0.45)  # solar panels
                use = pix[(v > 0.2) & ~panel]  # and no deep shadow
                colour, _ = main_colour(use if len(use) > 40 else pix)
                if colour is not None:
                    found[kind] = [int(c) for c in colour]
            out[b["id"]] = found
        return out

    result = {}
    with ThreadPoolExecutor(4) as pool:
        for part in pool.map(chunk_roofs, world["chunks"].items()):
            result.update(part)
    (ROOT / "data" / "raw" / region / "roofs.json").write_text(json.dumps(result))
    print(f"roof colours for {sum(bool(v) for v in result.values())} of {len(result)} buildings")


if __name__ == "__main__":
    main()
