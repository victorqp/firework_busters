"""What really stands in front of every house: green or paved, from the national aerial photo in near infrared, taken in
summer, where everything that grows lights up, and hedges and bushes, from the
national laser scan. Needs a finished map; run recolour.py afterwards to put the result in it.

Usage: python yards.py regions/<region>.json   -> data/raw/<id>/yards.json:
{building: [per cent green, plants, green]}: plants as along, out, height and green as from, to, out, one after the other,
in decimetres from the left end of the front.
"""
import gzip
import io
import json
import math
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

from facades import fetch
from fronts import front
from relief import Heights
from roofs import WMS as COLOUR

ROOT = Path(__file__).resolve().parents[2]
SIZE = 250
WMS = COLOUR.replace("luchtfotorgb", "luchtfotocir").replace("Actueel_orthoHR", "Actueel_ortho25IR").replace("width=1000&height=1000", "width=1096&height=1096")


def main():
    region = json.loads(Path(sys.argv[1]).read_text())["id"]
    raw = ROOT / "data" / "raw" / region
    world = json.loads(gzip.decompress((ROOT / "data" / "regions" / region / "world.json.gz").read_bytes()))
    yards, tiles = {}, defaultdict(list)
    for c in world["chunks"].values():
        for b in c["buildings"]:
            f = front(b, world["origin"]) if b["g"] > 50 and b["d"] >= 0 else None
            if not f:
                continue
            (ax, ay), (bx, by), _, n = f
            long = math.dist((ax, ay), (bx, by))
            if long < 2:
                continue
            ux, uy = (bx - ax) / long, (by - ay) / long
            s, d = np.meshgrid(np.arange(.25, long, .5), np.arange(.45, b["g"] / 100, .5) if b["g"] > 95 else np.array([b["g"] / 200]))
            x, y = ax + ux * s + n[0] * d, ay + uy * s + n[1] * d
            yards[b["id"]] = (s, d, x, y)
            tiles[math.floor(float(x.mean()) / SIZE), math.floor(float(y.mean()) / SIZE)].append(b["id"])
    print(f"{len(yards)} front yards in {len(tiles)} pictures", flush=True)
    scan = Heights(raw) if (raw / "heights.npz").exists() else None

    def look(item):
        (i, j), ids = item
        pad = 12
        x0, y0, n = i * SIZE - pad, j * SIZE - pad, (SIZE + 2 * pad)
        url = f"{WMS}{x0},{y0},{x0 + n},{y0 + n}"
        img = np.asarray(Image.open(io.BytesIO(fetch(url))).convert("RGB"))
        k, out = img.shape[0] / n, []
        for key in ids:
            s, d, x, y = yards[key]
            u, v = ((x - x0) * k).astype(int), ((y0 + n - y) * k).astype(int)
            ok = (u >= 0) & (v >= 0) & (u < img.shape[1]) & (v < img.shape[0])
            pix = img[np.clip(v, 0, img.shape[0] - 1), np.clip(u, 0, img.shape[1] - 1)]
            # Leaves throw back infrared and swallow red, also in the shade. Here infrared is shown as red and red as green.
            p = pix.astype(float)
            green = ((p[..., 0] - p[..., 1]) / (p[..., 0] + p[..., 1] + 8) > .2) & ok
            out.append((key, green))
        return out
    result = {}
    with ThreadPoolExecutor(4) as pool:
        for n, part in enumerate(pool.map(look, tiles.items()), 1):
            for key, green in part:
                s, d, x, y = yards[key]
                things = []
                if scan:
                    i, j = ((scan.y1 - y) * 2).astype(int), ((x - scan.x0) * 2).astype(int)
                    fits = (i >= 0) & (j >= 0) & (i < scan.dsm.shape[0]) & (j < scan.dsm.shape[1])
                    i, j = np.clip(i, 0, scan.dsm.shape[0] - 1), np.clip(j, 0, scan.dsm.shape[1] - 1)
                    low = scan.dtm[max(0, i.min() // 2 - 3):i.max() // 2 + 4, max(0, j.min() // 2 - 3):j.max() // 2 + 4]
                    low = low[low > -30000]
                    top = scan.dsm[i, j]
                    if len(low):
                        high = np.where(fits & (top > -30000), (top - np.median(low)) / 100, 0)
                        for a in range(s.shape[0]):
                            for c in range(s.shape[1]):
                                # Higher than three metres is a tree or an awning, less than a third is a pot or noise.
                                # What grows is green from above; anything else may be a parked car or a bin.
                                if .35 < high[a, c] < 2.6 and green[max(0, a - 1):a + 2, max(0, c - 1):c + 2].any():
                                    things += [round(float(s[a, c]) * 10), round(float(d[a, c]) * 10), round(float(high[a, c]) * 10)]
                runs = []
                for a in range(s.shape[0]):
                    c = 0
                    while c < s.shape[1]:
                        if green[a, c]:
                            e = c
                            while e + 1 < s.shape[1] and green[a, e + 1]:
                                e += 1
                            runs += [round(float(s[a, c]) * 10 - 2.5), round(float(s[a, e]) * 10 + 2.5), round(float(d[a, 0]) * 10)]
                            c = e
                        c += 1
                share = round(100 * float(green.mean()))
                result[key] = [share, things, [] if share > 75 else runs]
            if n % 40 == 0:
                print(f"{n}/{len(tiles)}", flush=True)
    (raw / "yards.json").write_text(json.dumps(result, separators=(",", ":")))
    print(f"green: {np.median([r[0] for r in result.values()]):.0f} % in the middle; with plants: {sum(bool(r[1]) for r in result.values())} of {len(result)}")


if __name__ == "__main__":
    main()
