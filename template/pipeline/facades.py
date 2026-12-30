"""Rectify photographed walls: find each building's visible walls and warp them to a flat picture."""
import gzip
import io
import json
import math
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image
from pyproj import Transformer

from mapillary import token

ROOT = Path(__file__).resolve().parents[2]
PX = 32  # pixels per metre in a rectified wall
CAMERA_HEIGHT = 2.2
DETAIL = "id,computed_geometry,computed_rotation,camera_type,camera_parameters,width,height,captured_at,thumb_2048_url"
TO_RD = Transformer.from_crs(4326, 28992, always_xy=True)


def fetch(url, auth=None, tries=4):
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"Authorization": f"OAuth {auth}"} if auth else {})
            with urllib.request.urlopen(req, timeout=40) as res:
                return res.read()
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt == tries - 1:
                raise
            time.sleep(2 ** attempt)


def load_photo(photo_id, auth):
    """The picture is only held in memory; nothing is written to disk."""
    meta = json.loads(fetch(f"https://graph.mapillary.com/{photo_id}?" + urllib.parse.urlencode({"fields": DETAIL}), auth))
    if not meta.get("computed_rotation") or not meta.get("computed_geometry") or not meta.get("camera_parameters") \
            and meta.get("camera_type") not in ("spherical", "equirectangular"):
        return None
    image = Image.open(io.BytesIO(fetch(meta["thumb_2048_url"]))).convert("RGB")
    return meta, np.asarray(image)


def rotation(vec):
    """Rotation vector to matrix; maps world (east, north, up) to camera (right, down, forward)."""
    v = np.array(vec, float)
    a = np.linalg.norm(v)
    if a < 1e-9:
        return np.eye(3)
    x, y, z = v / a
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + math.sin(a) * k + (1 - math.cos(a)) * k @ k


def project(meta, shape, world):
    """World offsets from the camera (N, 3) to pixel positions; NaN when behind the camera."""
    h, w = shape[:2]
    c = world @ rotation(meta["computed_rotation"]).T
    x, y, z = c.T
    if meta["camera_type"] in ("spherical", "equirectangular"):
        return np.stack([(np.arctan2(x, z) / (2 * np.pi) + 0.5) * w, (0.5 - np.arctan2(-y, np.hypot(x, z)) / np.pi) * h], 1)
    p = (list(meta["camera_parameters"]) + [0, 0, 0])[:3]
    with np.errstate(divide="ignore", invalid="ignore"):
        if meta["camera_type"] == "fisheye":
            r = np.hypot(x, y)
            theta = np.arctan2(r, z)
            s = p[0] * theta * (1 + theta ** 2 * (p[1] + theta ** 2 * p[2])) / np.where(r == 0, 1, r)
            u, v = x * s, y * s
        else:
            a, b = x / z, y / z
            r2 = a * a + b * b
            s = p[0] * (1 + r2 * (p[1] + r2 * p[2]))
            u, v = a * s, b * s
    size = max(w, h)
    out = np.stack([u * size + w / 2, v * size + h / 2], 1)
    out[z <= 0.1] = np.nan
    return out


def rectify(photo, wall):
    """Warp one wall ((ax, ay), (bx, by), height), seen from outside, to a flat picture. Returns None if out of view."""
    meta, img = photo
    cx, cy = TO_RD.transform(*meta["computed_geometry"]["coordinates"])
    (ax, ay), (bx, by), top = wall
    length = math.hypot(bx - ax, by - ay)
    w, h = int(length * PX), int(top * PX)
    s, z = np.meshgrid((np.arange(w) + 0.5) / w, top - (np.arange(h) + 0.5) / PX)
    world = np.stack([ax + s * (bx - ax) - cx, ay + s * (by - ay) - cy, z - CAMERA_HEIGHT], -1).reshape(-1, 3)
    uv = project(meta, img.shape, world)
    ok = np.isfinite(uv).all(1) & (uv[:, 0] >= 0) & (uv[:, 1] >= 0) & (uv[:, 0] < img.shape[1] - 1) & (uv[:, 1] < img.shape[0] - 1)
    if ok.mean() < 0.7:
        return None
    out = np.zeros((h * w, 3), np.uint8)
    i = uv[ok].astype(int)
    out[ok] = img[i[:, 1], i[:, 0]]
    return out.reshape(h, w, 3)


def buildings(region):
    """id -> outer walls as ((ax, ay), (bx, by), height) in RD metres; a to b is left to right from outside."""
    world = json.loads(gzip.decompress((ROOT / "data" / "regions" / region / "world.json.gz").read_bytes()))
    ox, oy = world["origin"]
    raw = []
    for chunk in world["chunks"].values():
        for b in chunk["buildings"]:
            v = [((b["o"][0] + b["v"][i]) / 100 + ox, (b["o"][1] + b["v"][i + 1]) / 100 + oy, b["v"][i + 2] / 100)
                 for i in range(0, len(b["v"]), 3)]
            walls = []
            for face in b["w"]:
                pts = [v[i] for i in face[0]]
                if min(p[2] for p in pts) > 1:
                    continue
                nx = sum((p[1] - q[1]) * (p[2] + q[2]) for p, q in zip(pts, pts[1:] + pts[:1]))
                ny = sum((p[2] - q[2]) * (p[0] + q[0]) for p, q in zip(pts, pts[1:] + pts[:1]))
                n = math.hypot(nx, ny)
                if n < 1e-6:
                    continue
                ux, uy = -ny / n, nx / n  # left to right for somebody looking at the wall
                along = [p[0] * ux + p[1] * uy for p in pts]
                a, c = pts[along.index(min(along))], pts[along.index(max(along))]
                if max(along) - min(along) < 3.5:
                    continue
                # Eaves height: gables rise above it, which the rectified picture does not need.
                ends = [max(p[2] for p, s in zip(pts, along) if abs(s - e) < 0.3) for e in (min(along), max(along))]
                walls.append(((a[0], a[1]), (c[0], c[1]), min(ends)))
            raw.append((b["id"], b, walls))
    return raw


def best_views(walls, shots, limit=3):
    """Pick (wall index, shot) pairs that look at a wall from close by and nearly straight on."""
    found = []
    for k, (a, c, top) in enumerate(walls):
        length = math.hypot(c[0] - a[0], c[1] - a[1])
        ux, uy = (c[0] - a[0]) / length, (c[1] - a[1]) / length
        nx, ny = uy, -ux  # outward
        mx, my = (a[0] + c[0]) / 2, (a[1] + c[1]) / 2
        for s in shots:
            dx, dy = s[1] - mx, s[2] - my
            d = math.hypot(dx, dy)
            facing = (dx * nx + dy * ny) / (d or 1)
            if not 5 < d < 26 or facing < 0.6 or top < 2.2:
                continue
            if not s[4]:  # the whole wall has to fit in the picture
                look = math.degrees(math.atan2(-dx, -dy))
                if abs((look - s[3] + 180) % 360 - 180) > 25:
                    continue
            found.append((facing - abs(d - 11) * 0.03, k, s))
    found.sort(key=lambda f: -f[0])
    out, spots = [], []
    for score, k, s in found:
        if all(k != j or math.hypot(s[1] - x, s[2] - y) > 4 for j, x, y in spots):
            out.append((k, s))
            spots.append((k, s[1], s[2]))
        if len(out) == limit:
            break
    return out


def sample(region, workers=8, keep=10):
    """Save small rectified walls (keep pixels per metre) for every building to data/raw/<region>/facades/."""
    import sys
    from collections import defaultdict
    from concurrent.futures import ThreadPoolExecutor

    raw = ROOT / "data" / "raw" / region
    out = raw / "facades"
    out.mkdir(exist_ok=True)
    shots = json.loads((raw / "building_photos.json").read_text())
    walls = {}
    jobs = defaultdict(list)
    for key, _, w in buildings(region):
        walls[key] = w
        for k, s in best_views(w, shots.get(key, []), 4):
            if not (out / f"{key}_{k}_{s[0]}.png").exists():
                jobs[s[0]].append((key, k))
    auth = token()
    print(f"{len(jobs)} photos to look at", flush=True)

    def work(photo_id):
        try:
            photo = load_photo(photo_id, auth)
            if photo is None:
                return 0
            done = 0
            for key, k in jobs[photo_id]:
                flat = rectify(photo, walls[key][k])
                if flat is None:
                    continue
                size = (max(1, flat.shape[1] * keep // PX), max(1, flat.shape[0] * keep // PX))
                Image.fromarray(flat).resize(size, Image.BOX).save(out / f"{key}_{k}_{photo_id}.png")
                done += 1
            return done
        except Exception as err:  # one bad photo must not stop the rest
            print(f"{photo_id}: {type(err).__name__} {getattr(err, 'code', '')}", file=sys.stderr, flush=True)
            return 0

    saved = 0
    with ThreadPoolExecutor(workers) as pool:
        for n, count in enumerate(pool.map(work, list(jobs)), 1):
            saved += count
            if n % 200 == 0:
                print(f"{n}/{len(jobs)} photos, {saved} walls", flush=True)
    print(f"finished: {saved} walls", flush=True)


if __name__ == "__main__":
    import sys
    sample(json.loads(Path(sys.argv[1]).read_text())["id"])
