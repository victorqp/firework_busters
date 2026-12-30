"""Download ground and surface heights (AHN, the national laser scan) for one region.

Usage: python heights.py regions/<region>.json

Writes data/raw/<region id>/heights.npz: `dtm` is the bare ground per metre, `dsm` the top of
everything per half metre, both in centimetres above sea level with row 0 in the north;
-32768 where nothing was measured, such as under buildings. `x0` and `y1` are the west and north edges.
"""
import io
import json
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
WCS = "https://service.pdok.nl/rws/ahn/wcs/v1_0?service=WCS&version=2.0.1&request=GetCoverage&format=image/tiff"
TILE, NONE = 500, -32768


def tile(layer, x, y):
    url = f"{WCS}&coverageId={layer}_05m&subset=x({x},{x + TILE})&subset=y({y},{y + TILE})"
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "region-pipeline/1.0"})
            with urllib.request.urlopen(req, timeout=120) as res:
                a = np.asarray(Image.open(io.BytesIO(res.read()))).astype(np.float32)
            assert a.shape == (TILE * 2, TILE * 2), a.shape
            return np.where((a > 500) | (a < -100), np.nan, a)
        except (OSError, AssertionError):
            if attempt == 4:
                raise
            time.sleep(2 ** attempt)


def main():
    region = json.loads(Path(sys.argv[1]).read_text())["id"]
    raw = ROOT / "data" / "raw" / region
    out = raw / "heights.npz"
    if out.exists():
        print("heights: already there")
        return
    minx, miny, maxx, maxy = json.loads((raw / "area.json").read_text())["bbox"]
    x0, y0 = int(minx // 50 * 50) - 50, int(miny // 50 * 50) - 50
    nx, ny = int((maxx + 50 - x0) // TILE) + 1, int((maxy + 50 - y0) // TILE) + 1
    dtm = np.full((ny * TILE, nx * TILE), NONE, np.int16)
    dsm = np.full((ny * TILE * 2, nx * TILE * 2), NONE, np.int16)

    def cm(a):
        return np.where(np.isnan(a), NONE, np.round(np.nan_to_num(a) * 100)).astype(np.int16)
    for j in range(ny):
        for i in range(nx):
            x, y, top = x0 + i * TILE, y0 + j * TILE, (ny - 1 - j) * TILE
            fine = tile("dtm", x, y).reshape(TILE, 2, TILE, 2)
            n = (~np.isnan(fine)).sum((1, 3))
            mean = np.where(n > 0, np.nansum(fine, (1, 3)) / np.maximum(n, 1), np.nan)
            dtm[top:top + TILE, i * TILE:(i + 1) * TILE] = cm(mean)
            dsm[top * 2:(top + TILE) * 2, i * TILE * 2:(i + 1) * TILE * 2] = cm(tile("dsm", x, y))
        print(f"heights: {(j + 1) * nx} of {nx * ny} tiles", flush=True)
    np.savez_compressed(out, dtm=dtm, dsm=dsm, x0=x0, y1=y0 + ny * TILE)
    print(f"heights: {out.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
