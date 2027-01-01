"""List the Mapillary photos in a region and report how well they cover its buildings.

Usage: python mapillary.py regions/<region>.json   (needs MAPILLARY_TOKEN in .env)

Only photo metadata is stored, in data/raw/<id>/mapillary.json.
"""
import gzip
import json
import math
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from pyproj import Transformer
from shapely import STRtree
from shapely.geometry import LineString, MultiPoint, Point, Polygon, box, shape

ROOT = Path(__file__).resolve().parents[2]
FIELDS = "id,geometry,computed_geometry,captured_at,compass_angle,computed_compass_angle,is_pano,quality_score,creator"
LIMIT = 2000


def token():
    value = os.environ.get("MAPILLARY_TOKEN")
    if not value:
        for line in (ROOT / ".env").read_text().splitlines():
            if line.startswith("MAPILLARY_TOKEN="):
                value = line.split("=", 1)[1].strip().strip("\"'")
    if not value:
        raise SystemExit("MAPILLARY_TOKEN is empty")
    return value


def query(bbox, auth, limit=LIMIT, tries=5):
    url = "https://graph.mapillary.com/images?" + urllib.parse.urlencode(
        {"fields": FIELDS, "limit": limit, "bbox": ",".join(f"{v:.6f}" for v in bbox)})
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"Authorization": f"OAuth {auth}"})
            with urllib.request.urlopen(req, timeout=60) as res:
                return json.load(res)["data"]
        except urllib.error.HTTPError as err:
            body = err.read()[:300].decode(errors="replace")
            if "smaller bbox" in body:
                return None
            if err.code in (400, 401, 403) or attempt == tries - 1:
                raise SystemExit(f"Mapillary answered {err.code}: {body}")
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt == tries - 1:
                raise
        time.sleep(2 ** attempt)


def collect(bbox, auth, depth=0):
    """Split a cell into quarters whenever it holds more photos than one answer can."""
    found = query(bbox, auth)
    if found is not None and (len(found) < LIMIT or depth == 2):
        return found
    if depth == 2:  # thousands of photos share one spot; a sample of them is enough
        return query(bbox, auth, limit=300) or []
    w, s, e, n = bbox
    mx, my = (w + e) / 2, (s + n) / 2
    return [p for cell in ((w, s, mx, my), (mx, s, e, my), (w, my, mx, n), (mx, my, e, n)) for p in collect(cell, auth, depth + 1)]


def thin(cams):
    """Keep the best photo per 3 m spot and 30 degree heading; newer and sharper wins."""
    best = {}
    for cam in cams:
        x, y, heading, pano, p = cam
        spot = (int(x // 3), int(y // 3), "pano" if pano else int((heading or 0) % 360 // 30))
        score = (p.get("quality_score") or 0.5) + (p["captured_at"] / 3.15e10 - 45) * 0.05
        if spot not in best or score > best[spot][0]:
            best[spot] = (score, cam)
    return [cam for _, cam in best.values()]


def main():
    cfg = json.loads(Path(sys.argv[1]).read_text())
    raw = ROOT / "data" / "raw" / cfg["id"]
    area = json.loads((raw / "area.json").read_text())
    cache = raw / "mapillary.json"
    if cache.exists():
        photos = json.loads(cache.read_text())
    else:
        auth = token()
        w, s, e, n = area["bboxLonLat"]
        nx, ny = math.ceil((e - w) / 0.002), math.ceil((n - s) / 0.002)
        parts = raw / "mapillary_cells"
        parts.mkdir(exist_ok=True)

        def cell(index):
            i, j = index
            path = parts / f"{i}_{j}.json"
            if not path.exists():
                found = collect((w + (e - w) * i / nx, s + (n - s) * j / ny,
                                 w + (e - w) * (i + 1) / nx, s + (n - s) * (j + 1) / ny), auth)
                path.write_text(json.dumps(found))
            return json.loads(path.read_text())

        photos = {}
        with ThreadPoolExecutor(6) as pool:
            for done, found in enumerate(pool.map(cell, [(i, j) for i in range(nx) for j in range(ny)]), 1):
                photos.update((p["id"], p) for p in found)
                if done % 25 == 0:
                    print(f"{done}/{nx * ny} cells, {len(photos)} photos", flush=True)
        photos = list(photos.values())
        cache.write_text(json.dumps(photos))

    to_rd = Transformer.from_crs(4326, 28992, always_xy=True)
    inside = shape(area["area"])
    cams = []
    for p in photos:
        x, y = to_rd.transform(*(p.get("computed_geometry") or p["geometry"])["coordinates"])
        if inside.contains(Point(x, y)):
            cams.append((x, y, p.get("computed_compass_angle", p.get("compass_angle")), p.get("is_pano"), p))
    print(f"{len(cams)} photos inside the region, {sum(bool(c[3]) for c in cams)} panoramas")
    years = Counter(time.gmtime(c[4]["captured_at"] / 1000).tm_year for c in cams)
    print("years:", dict(sorted(years.items())))

    cams = thin(cams)
    print(f"{len(cams)} photos left after removing near duplicates", flush=True)
    world = json.loads(gzip.decompress((ROOT / "data" / "regions" / cfg["id"] / "world.json.gz").read_bytes()))
    ox, oy = world["origin"]
    prints, owner = [], []
    for chunk in world["chunks"].values():
        for b in chunk["buildings"]:
            pts = [((b["o"][0] + b["v"][i]) / 100 + ox, (b["o"][1] + b["v"][i + 1]) / 100 + oy) for i in range(0, len(b["v"]), 3)]
            hull = MultiPoint(pts).convex_hull
            if isinstance(hull, Polygon):
                prints.append(hull)
                owner.append(b)
    tree = STRtree(prints)
    hoods = [(n["name"], shape(n["geometry"])) for n in area["neighbourhoods"]]
    views = defaultdict(set)
    shots = defaultdict(list)
    for k, (x, y, heading, pano, _) in enumerate(cams):
        here = Point(x, y)
        for i in tree.query(here.buffer(30)):
            c = prints[i].centroid
            if prints[i].distance(here) > 30:
                continue
            bearing = math.degrees(math.atan2(c.x - x, c.y - y)) % 360
            if not pano and (heading is None or abs((bearing - heading + 180) % 360 - 180) > 40):
                continue
            # Hidden when another building stands between the camera and this one.
            near = prints[i].exterior.interpolate(prints[i].exterior.project(here))
            sight = LineString([here, near])
            if any(j != i and prints[j].intersection(sight).length > 0.5 for j in tree.query(sight)):
                continue
            if cams[k][4]["captured_at"] / 31556952000 + 1970 < owner[i]["y"] + 1:
                continue  # taken before the house was finished: it shows a building site
            views[i].add(int(bearing // 30))
            shots[i].append([cams[k][4]["id"], round(x, 2), round(y, 2), round(heading or 0, 1), bool(pano), round(prints[i].distance(here), 1), round(bearing, 1)])
    (raw / "building_photos.json").write_text(json.dumps({owner[i]["id"]: v for i, v in shots.items()}))
    total, seen, multi = Counter(), Counter(), Counter()
    for i, p in enumerate(prints):
        if p.area < 25:  # sheds
            continue
        name = next((n for n, g in hoods if g.contains(p.centroid)), "edge")
        total[name] += 1
        seen[name] += bool(views[i])
        multi[name] += len(views[i]) >= 3
    print("buildings over 25 m2: seen at all / from 3 or more directions")
    for name in [*(n for n, _ in hoods), "edge"]:
        t = total[name] or 1
        print(f"  {name}: {total[name]} buildings, {seen[name]} ({100 * seen[name] // t}%), {multi[name]} ({100 * multi[name] // t}%)")
    t = sum(total.values())
    print(f"  total: {t}, {sum(seen.values())} ({100 * sum(seen.values()) // t}%), {sum(multi.values())} ({100 * sum(multi.values()) // t}%)")


if __name__ == "__main__":
    main()
