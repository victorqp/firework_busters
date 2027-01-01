"""Pictures to measure real fronts from: for every row of houses a few neighbours side by side, seen from the least obstructed spot.

Usage: python fronts.py regions/<region>.json [windows per row | ends | shops]
`ends` takes the first and the last house of every row, with its neighbour: those are often built differently.
Writes data/raw/<id>/fronts/<row>_<window>_<rank>.jpg and fronts.json with the houses in each picture. The pictures are only for
measuring by eye; the result goes into "layouts" and "fronts" of regions/<id>.looks.json.
"""
import gzip
import json
import math
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

import facades
from facades import ROOT, load_photo, rectify
from looks import unusable
from mapillary import token
from paint import _terraces

SCALE = 24  # pixels per metre in the picture


def front(b, origin):
    """The street front of a building, from left to right for who looks at it: two points, height, outward direction."""
    p = [((b["o"][0] + b["v"][i * 3]) / 100 + origin[0], (b["o"][1] + b["v"][i * 3 + 1]) / 100 + origin[1], b["v"][i * 3 + 2] / 100) for i in b["w"][b["d"]][0]]
    nx = sum((q[1] - r[1]) * (q[2] + r[2]) for q, r in zip(p, p[1:] + p[:1]))
    ny = sum((q[2] - r[2]) * (q[0] + r[0]) for q, r in zip(p, p[1:] + p[:1]))
    n = math.hypot(nx, ny)
    if n < 1e-6:
        return None
    nx, ny = nx / n, ny / n
    along = [-ny * q[0] + nx * q[1] for q in p]
    a, c = p[along.index(min(along))], p[along.index(max(along))]
    return (a[0], a[1]), (c[0], c[1]), max(q[2] for q in p), (nx, ny)


def whole(b, origin):
    """The stretch of the whole house as seen from the street: a front often has parts that stand back or stick out.
    Left and right end along the line of the main wall, in metres from its left end."""
    f = front(b, origin)
    if not f:
        return None
    (ax, ay), (cx, cy), _, (nx, ny) = f
    long = math.hypot(cx - ax, cy - ay) or 1
    ux, uy, lo, hi = (cx - ax) / long, (cy - ay) / long, 0., long
    for k, face in enumerate(b["w"]):
        g = front({**b, "d": k}, origin) if not b.get("e") or b["e"][k] else None
        if not g or g[3][0] * nx + g[3][1] * ny < .95:
            continue
        back = -((g[0][0] - ax) * nx + (g[0][1] - ay) * ny)
        if -2.5 < back < 4:
            s = [(q[0] - ax) * ux + (q[1] - ay) * uy for q in g[:2]]
            lo, hi = min(lo, *s), max(hi, *s)
    return lo, hi


def rows(world):
    """Rows of houses, each split into stretches that lie in one plane."""
    homes = {b["id"]: b for c in world["chunks"].values() for b in c["buildings"] if b["n"] and b["d"] >= 0 and max(b["v"][2::3]) > 360}
    info = {i: (b["o"][0] / 100, b["o"][1] / 100, b["y"], max(b["v"][2::3]) / 100) for i, b in homes.items()}
    outlines = {i: [((b["o"][0] + b["v"][k]) / 100, (b["o"][1] + b["v"][k + 1]) / 100) for k in range(0, len(b["v"]), 3)] for i, b in homes.items()}
    out = []
    for group in _terraces(info, outlines)[0]:
        faces = [(i, f) for i in group if i in homes and (f := front(homes[i], world["origin"]))]
        while faces:
            _, (a, _, _, n) = faces[0]
            same = [(i, f) for i, f in faces if f[3][0] * n[0] + f[3][1] * n[1] > .985 and abs((f[0][0] - a[0]) * n[0] + (f[0][1] - a[1]) * n[1]) < 1.6]
            faces = [x for x in faces if x not in same]
            same.sort(key=lambda x: -n[1] * x[1][0][0] + n[0] * x[1][0][1])
            out.append(same)
    return sorted(out, key=lambda r: -len(r))


def shops(world, shots):
    """The stretch of wall of every place with a name, with some of what is next to it."""
    ox, oy = world["origin"]
    for c in world["chunks"].values():
        for b in c["buildings"]:
            for k, x, y, wide, kind, name, *_ in b.get("p", []):
                if not name:
                    continue
                f = front({**b, "d": k}, world["origin"])
                if not f:
                    continue
                (ax, ay), (bx, by), top, n = f
                long = math.dist((ax, ay), (bx, by)) or 1
                ux, uy = (bx - ax) / long, (by - ay) / long
                at, half = (x / 100 + ox - ax) * ux + (y / 100 + oy - ay) * uy, max(wide / 200 + 2.5, 5)
                s, e = max(0, at - half), min(long, at + half)
                if e - s > 2.5:
                    yield b["id"], name, kind, ((ax + ux * s, ay + uy * s), (ax + ux * e, ay + uy * e), min(top, 7.5) + .2), n


def main():
    region = json.loads(Path(sys.argv[1]).read_text())["id"]
    ends = len(sys.argv) > 2 and sys.argv[2] == "ends"
    many = int(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[2].isdigit() else 1
    raw = ROOT / "data" / "raw" / region
    world = json.loads(gzip.decompress((ROOT / "data" / "regions" / region / "world.json.gz").read_bytes()))
    shots = json.loads((raw / "building_photos.json").read_text())
    folder = raw / "fronts"
    folder.mkdir(exist_ok=True)
    facades.PX = SCALE
    jobs, every = [], sys.argv[2:3] == ["shops"]
    if every:
        world["near"] = [s for v in shots.values() for s in v]
        world["near"] = list({s[0]: s for s in world["near"]}.values())
        for r, (i, name, kind, wall, n) in enumerate(shops(world, shots)):
            (ax, ay), (bx, by), _ = wall
            mx, my, long, seen = (ax + bx) / 2, (ay + by) / 2, math.dist((ax, ay), (bx, by)), {}
            for shot in world["near"]:
                dx, dy = shot[1] - mx, shot[2] - my
                d = math.hypot(dx, dy) or 1
                facing = (dx * n[0] + dy * n[1]) / d
                if 4 < d < 32 and facing > .6 and (shot[4] or abs((math.degrees(math.atan2(-dx, -dy)) - shot[3] + 180) % 360 - 180) < 28):
                    seen[shot[0]] = (facing - abs(d - max(9, long * .8)) * .025, shot)
            best = []
            for _, shot in sorted(seen.values(), key=lambda v: -v[0]):
                if all(math.dist(shot[1:3], o[1:3]) > 3 for o in best):
                    best.append(shot)
                if len(best) == 6:
                    break
            if best:
                jobs.append((f"shop{r}", 0, [(name, (wall[0], wall[1]))], wall, best))
    for r, row in enumerate([] if every else rows(world)):
        size = min(len(row), 3)
        starts = sorted({round(k * (len(row) - size) / max(many, 1)) if many > 1 else (len(row) - size) // 2 for k in range(many)})
        if ends:
            if len(row) < 4:
                continue
            size, starts = 2, [0, len(row) - 2]
        for w, s in enumerate(starts, 8 if ends else 0):
            part = row[s:s + size]
            a, c = part[0][1][0], part[-1][1][1]
            long = math.dist(a, c)
            if not 3 < long < 34:
                part = part[:1]
                a, c = part[0][1][0], part[0][1][1]
                long = math.dist(a, c)
            n, top = part[0][1][3], max(f[2] for _, f in part)
            mx, my = (a[0] + c[0]) / 2, (a[1] + c[1]) / 2
            seen = {}
            for i, _ in part:
                for shot in shots.get(i, []):
                    dx, dy = shot[1] - mx, shot[2] - my
                    d = math.hypot(dx, dy) or 1
                    facing = (dx * n[0] + dy * n[1]) / d
                    if not shot[4]:
                        look = math.degrees(math.atan2(-dx, -dy))
                        if abs((look - shot[3] + 180) % 360 - 180) > 25 or d < long * .75:
                            continue
                    if 5 < d < 30 and facing > .7:
                        seen[shot[0]] = (facing - abs(d - max(10, long * .75)) * .025, shot)
            best = []
            for score, shot in sorted(seen.values(), key=lambda v: -v[0]):
                if all(math.dist(shot[1:3], o[1:3]) > 3 for o in best):
                    best.append(shot)
                if len(best) == 6:
                    break
            if best:
                jobs.append((r, w, part, (a, c, top + .3), best))
    print(f"{len(jobs)} stretches of {sum(len(p) for _, _, p, _, _ in jobs)} houses", flush=True)
    auth = token()

    def work(job):
        r, w, part, wall, best = job
        found = []
        for shot in best:
            try:
                photo = load_photo(shot[0], auth)
                flat = photo and rectify(photo, wall)
            except Exception:  # one bad photo must not stop the rest
                continue
            if flat is None or not isinstance(flat, np.ndarray):
                continue
            hidden = unusable(flat[int(flat.shape[0] * .15):]).mean()
            sharp = np.abs(np.diff(flat.astype(float).mean(-1), axis=1)).mean()
            found.append((sharp * .06 - hidden * 4, flat))
            if len(found) > 3:
                break
        found.sort(key=lambda f: -f[0])
        for k, (_, flat) in enumerate(found[:2]):
            Image.fromarray(flat).save(folder / f"{r}_{w}_{k}.jpg", quality=88)
        a = wall[0]
        length = math.dist(wall[0], wall[1])
        ux, uy = (wall[1][0] - a[0]) / length, (wall[1][1] - a[1]) / length
        return {"row": r, "window": w, "pictures": min(2, len(found)), "size": [round(length, 2), round(wall[2], 2)],
                "houses": [[i, *(round((q[0] - a[0]) * ux + (q[1] - a[1]) * uy, 2) for q in f[:2])] for i, f in part]}
    notes, file = [], raw / ("fronts_ends.json" if ends else "fronts_shops.json" if every else "fronts.json")
    with ThreadPoolExecutor(5) as pool:
        for n, note in enumerate(pool.map(work, jobs), 1):
            notes.append(note)
            if n % 25 == 0:
                print(f"{n}/{len(jobs)}", flush=True)
                file.write_text(json.dumps(notes))
    file.write_text(json.dumps(notes))
    print(f"finished: {sum(n['pictures'] > 0 for n in notes)} stretches with a picture")


if __name__ == "__main__":
    main()
