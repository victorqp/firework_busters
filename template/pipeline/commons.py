"""Find free photos of buildings and landmarks on Wikimedia Commons for one region.

Usage: python commons.py regions/<region>.json

Writes data/raw/<region id>/commons.json: per photo its place, title, page, author, licence and the building it most
likely shows. Only free licences are kept (public domain, CC0, CC BY, CC BY-SA), and no pictures are stored. They are
there to look at when noting the looks of a building; whoever uses one lists it under "photos" in the looks file, so
that its author is credited.
"""
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from pyproj import Transformer
from shapely import STRtree, make_valid
from shapely.geometry import Point, box, shape

ROOT = Path(__file__).resolve().parents[2]
API = "https://commons.wikimedia.org/w/api.php?"
FREE = re.compile(r"^(cc0|public domain|pd|cc by(-sa)? [\d.]+)", re.I)


def ask(**query):
    """One question a second at most, and as long a pause as the server asks for."""
    url = API + urllib.parse.urlencode({"format": "json", "formatversion": 2, "maxlag": 5, "action": "query", **query})
    for _ in range(12):
        time.sleep(1)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "region-pipeline/1.0 (one request per second)"}), timeout=60) as res:
                answer = json.load(res)
            if answer.get("error", {}).get("code") != "maxlag":
                return answer
            time.sleep(5)
        except urllib.error.HTTPError as err:
            if err.code not in (429, 503):
                raise
            wait = err.headers.get("Retry-After", "")
            time.sleep(min(600, int(wait) if wait.isdigit() else 60))
    raise SystemExit("Wikimedia Commons is too busy; run this again later")


def main():
    cfg = json.loads(Path(sys.argv[1]).read_text())
    raw = ROOT / "data" / "raw" / cfg["id"]
    out = raw / "commons.json"
    if out.exists():
        print(f"commons: {len(json.loads(out.read_text()))} photos, already there")
        return
    meta = json.loads((raw / "area.json").read_text())
    area, to_ll = make_valid(shape(meta["area"])), Transformer.from_crs(28992, 4326, always_xy=True)
    minx, miny, maxx, maxy = map(int, area.bounds)
    found, todo = {}, [(x, y, 500) for x in range(minx, maxx, 500) for y in range(miny, maxy, 500)]
    while todo:
        x, y, size = todo.pop()
        if not box(x, y, x + size, y + size).intersects(area):
            continue
        lon, lat = to_ll.transform(x + size / 2, y + size / 2)
        hits = ask(list="geosearch", gsnamespace=6, gslimit=500, gsradius=max(10, round(size * .72)), gscoord=f"{lat:.6f}|{lon:.6f}").get("query", {}).get("geosearch", [])
        if len(hits) >= 500 and size > 60:  # more than one answer holds: look in smaller squares
            todo += [(x + dx, y + dy, size // 2) for dx in (0, size // 2) for dy in (0, size // 2)]
            continue
        found.update({h["pageid"]: h for h in hits})
    ids, photos, to_rd = list(found), [], Transformer.from_crs(4326, 28992, always_xy=True)
    houses = [(f["id"].rsplit(".", 1)[-1], f) for f in json.loads((raw / "3dbag.json").read_text())]
    middles = [Point([sum(v[k] * f["transform"]["scale"][k] + f["transform"]["translate"][k] for v in f["vertices"]) / len(f["vertices"]) for k in (0, 1)]) for _, f in houses]
    tree = STRtree(middles)
    for i in range(0, len(ids), 50):
        pages = ask(prop="imageinfo", pageids="|".join(map(str, ids[i:i + 50])), iiprop="extmetadata|url|mime", iiextmetadatafilter="LicenseShortName|Artist|DateTimeOriginal|ObjectName").get("query", {}).get("pages", [])
        for p in pages:
            info = (p.get("imageinfo") or [{}])[0]
            data = {k: re.sub(r"<[^>]+>", "", str(v.get("value", ""))).strip() for k, v in info.get("extmetadata", {}).items()}
            spot = Point(to_rd.transform(found[p["pageid"]]["lon"], found[p["pageid"]]["lat"]))
            if info.get("mime") not in ("image/jpeg", "image/png") or not FREE.match(data.get("LicenseShortName", "")) or not area.contains(spot):
                continue
            near = tree.nearest(spot)
            photos.append({"title": p["title"][5:], "page": info["descriptionurl"], "author": data.get("Artist", "")[:120], "licence": data["LicenseShortName"],
                           "date": data.get("DateTimeOriginal", "")[:10], "x": round(spot.x, 1), "y": round(spot.y, 1), "building": houses[near][0] if middles[near].distance(spot) < 40 else ""})
    out.write_text(json.dumps(photos, ensure_ascii=False))
    print(f"commons: {len(photos)} free photos, near {len({p['building'] for p in photos} - {''})} buildings")


if __name__ == "__main__":
    main()
