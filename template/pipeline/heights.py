"""Download ground and surface heights (AHN, the national laser scan) for one region.

Usage: python heights.py regions/<region>.json

Writes data/raw/<region id>/heights.npz: `dtm` is the bare ground per metre, `dsm` the top of
everything per half metre, both in centimetres above sea level with row 0 in the north;
-32768 where nothing was measured, such as under buildings. `x0` and `y1` are the west and north edges.
"""
import io
import json
import os
import sys
import time
import urllib.request
from functools import lru_cache
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.windows import from_bounds

ROOT = Path(__file__).resolve().parents[2]
WCS = "https://service.pdok.nl/rws/ahn/wcs/v1_0?service=WCS&version=2.0.1&request=GetCoverage&format=image/tiff"
TILE, NONE = 500, -32768


# The newest scan (AHN5, 2023-2025, CC-BY) comes in sheets of 5 by 6.25 km. The service above still has the one before, of
# about 2020, without the houses, trees and hedges of the last years; it is used where the new one is missing.
NEW = "/vsicurl/https://basisdata.nl/hwh-ahn/AHN5/{0}/{1}_{2}_{3}.TIF"
SHEETS = {475: {60: 24, 100: 25, 140: 26, 180: 27, 220: 28}, 450: {60: 30, 100: 31, 140: 32, 180: 33, 220: 34}, 425: {60: 37, 100: 38, 140: 39, 180: 40, 220: 41},
          400: {60: 43, 100: 44, 140: 45, 180: 46}, 375: {60: 49, 100: 50, 140: 51, 180: 52}, 350: {140: 57, 180: 58}}  # south and west side in km
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".TIF", GDAL_HTTP_MAX_RETRY="5", GDAL_HTTP_RETRY_DELAY="2")


@lru_cache(None)
def sheet(layer, x, y):
    """The open sheet with this corner, or None."""
    sx, sy = (x - 20000) // 40000 * 40 + 20, y // 25000 * 25
    number = SHEETS.get(sy, {}).get(sx)
    if not number:
        return None
    east, north = x - sx * 1000, y - sy * 1000
    name = f"{number}{'CDGH'[east // 10000] if north < 12500 else 'ABEF'[east // 10000]}{'Z' if north % 12500 < 6250 else 'N'}{1 if east % 10000 < 5000 else 2}"
    for year in (2025, 2024, 2023, 2022):
        try:
            f = rasterio.open(NEW.format({"dsm": "03a_DSM_50cm", "dtm": "02a_DTM_50cm"}[layer], year, {"dsm": "R", "dtm": "M"}[layer], name))
        except rasterio.errors.RasterioIOError:
            continue
        if f.bounds.left <= x < f.bounds.right and f.bounds.bottom <= y < f.bounds.top:
            print(f"heights: sheet {name} of {year}", flush=True)
            return f
    return None


def tile(layer, x, y):
    """Half a kilometre of the newest scan, put together from the sheets it lies on; else of the one before."""
    out, cuts = np.full((TILE * 2, TILE * 2), np.nan, np.float32), lambda a, size: sorted({a, a + TILE, *(k for k in range(a // size * size, a + TILE + size, size) if a < k < a + TILE)})
    xs, ys = cuts(x, 5000), cuts(y, 6250)
    for x0, x1 in zip(xs, xs[1:]):
        for y0, y1 in zip(ys, ys[1:]):
            f = sheet(layer, x0, y0)
            if f is None:
                return older(layer, x, y)
            a = f.read(1, window=from_bounds(x0, y0, x1, y1, f.transform)).astype(np.float32)
            a[(a > 500) | (a < -100)] = np.nan
            out[(y + TILE - y1) * 2:(y + TILE - y0) * 2, (x0 - x) * 2:(x1 - x) * 2] = a
    return out


def older(layer, x, y):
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
