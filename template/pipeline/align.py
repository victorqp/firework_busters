"""Find out where a street photo was really taken. The position that comes with a photo is often several metres off, and then
everything measured on a wall is shifted and has the wrong size. The line between the sky and the buildings is known from
the national 3D model; the camera is moved until that line lies where the photo shows it.
"""
import math

import numpy as np

from facades import CAMERA_HEIGHT, TO_RD, project

STEP = .5  # degrees between the directions looked at
AZ = np.radians(np.arange(0, 360, STEP))
EL = np.radians(np.arange(62, -3, -.35))


def skyline(photo):
    """How high the sky ends in every direction, in radians; NaN where trees or something nearby reach to the top."""
    meta, img = photo
    a, e = np.meshgrid(AZ, EL)
    far = np.stack([np.sin(a) * np.cos(e), np.cos(a) * np.cos(e), np.sin(e)], -1).reshape(-1, 3) * 100
    uv = project(meta, img.shape, far)
    ok = np.isfinite(uv).all(1) & (uv[:, 0] >= 0) & (uv[:, 1] >= 0) & (uv[:, 0] < img.shape[1] - 1) & (uv[:, 1] < img.shape[0] - 1)
    col = np.zeros((len(far), 3), np.float32)
    i = uv[ok].astype(int)
    col[ok] = img[i[:, 1], i[:, 0]]
    col, ok = col.reshape(*a.shape, 3), ok.reshape(a.shape)
    light = col.mean(-1)
    sky = ok & (light > 105) & (col[..., 2] >= col[..., 0] - 9) & (col[..., 2] >= col[..., 1] - 14)
    jump = np.zeros(a.shape)
    jump[2:] = np.abs(col[2:] - col[:-2]).sum(-1)
    jump[2:][~ok[:-2]] = 0  # the upper side of the photo itself is no edge
    sky &= jump < 75  # clouds change slowly, the edge of a roof does not
    out = np.full(len(AZ), np.nan)
    start = np.argmax(ok, 0)
    for k in range(len(AZ)):
        s = start[k]
        if not ok[s, k] or not sky[s:s + 8, k].all():
            continue
        below = ~sky[s:, k]
        run = below[:-3] & below[1:-2] & below[2:-1]
        if run.any():
            out[k] = EL[s + int(np.argmax(run))]
    return out


def outline(buildings, x, y, reach=60):
    """Points less than a metre apart along every edge of the buildings around a place: x, y, height."""
    pts = []
    for p, edges in buildings:
        if abs(p[:, 0] - x).min() > reach or abs(p[:, 1] - y).min() > reach:
            continue
        for i, j in edges:
            a, b = p[i], p[j]
            if max(a[2], b[2]) < 2.3 or abs(a[0] - b[0]) + abs(a[1] - b[1]) < .2:
                continue
            n = max(1, int(np.linalg.norm(b - a) / .8))
            pts.append(a + (b - a) * (np.arange(n + 1) / n)[:, None])
    return np.concatenate(pts) if pts else np.zeros((0, 3))


def model(chunks, origin):
    out = []
    for c in chunks.values():
        for b in c["buildings"]:
            v = np.array(b["v"], float).reshape(-1, 3)
            v[:, 0] += b["o"][0]
            v[:, 1] += b["o"][1]
            v /= 100
            v[:, 0] += origin[0]
            v[:, 1] += origin[1]
            edges = {tuple(sorted(e)) for f in b["w"] + b["r"] for r in f for e in zip(r, r[1:] + r[:1])}
            out.append((v, list(edges)))
    return out


def seen_from(pts, x, y, h):
    d = np.hypot(pts[:, 0] - x, pts[:, 1] - y)
    near = d > 1.5
    az = (np.degrees(np.arctan2(pts[near, 0] - x, pts[near, 1] - y)) % 360 / STEP).astype(int) % len(AZ)
    el = np.arctan2(pts[near, 2] - h, d[near])
    line = np.full(len(AZ), -.03)
    np.maximum.at(line, az, el)
    # Half a metre close by is more than one step: fill small gaps.
    left, right = np.roll(line, 1), np.roll(line, -1)
    line = np.maximum(line, np.minimum(left, right))
    far, near = np.roll(line, 2), np.roll(line, -2)
    return np.maximum(line, np.minimum(far, near))


def cost(seen, line):
    """Sky where a building should be is a mistake; something higher than the building may be a tree. `seen` may hold several turns."""
    d = np.degrees(seen - line)
    return np.nanmean(np.where(d < 0, np.minimum(-d, 6), np.minimum(d, 3) * .6) + d * 0, axis=-1)


def register(photo, buildings, reach=10, least=120):
    """East and north metres to add to the noted position, the height of the camera, how far it is turned, and the mistake before and after.
    `least`: in how many directions, half a degree apart, the end of the sky must be known; an ordinary photo shows less of it than a panorama."""
    x, y = TO_RD.transform(*photo[0]["computed_geometry"]["coordinates"])
    seen, pts = skyline(photo), outline(buildings, x, y)
    if np.isfinite(seen).sum() < least or len(pts) < 200:
        return None
    turned = np.stack([np.roll(seen, t) for t in range(-6, 7)])

    def score(dx, dy, h):
        c = cost(turned, seen_from(pts, x + dx, y + dy, h))
        k = int(np.argmin(c))
        return float(c[k]), k - 6
    before = float(cost(seen, seen_from(pts, x, y, CAMERA_HEIGHT)))
    grid = [(score(dx, dy, CAMERA_HEIGHT), dx, dy, CAMERA_HEIGHT) for dx in np.arange(-reach, reach + .1, 1.) for dy in np.arange(-reach, reach + .1, 1.) if math.hypot(dx, dy) <= reach]
    grid.sort(key=lambda g: g[0][0])
    best = None
    for (c, t), dx, dy, h in grid[:3]:
        now, size = ((c, t), dx, dy, h), .5
        while size > .1:
            tries = [(score(now[1] + a, now[2] + b, now[3] + z), now[1] + a, now[2] + b, now[3] + z) for a in (-size, 0, size) for b in (-size, 0, size) for z in (-size * .5, 0, size * .5) if 1.3 < now[3] + z < 3.4]
            top = min(tries, key=lambda g: g[0][0])
            if top[0][0] < now[0][0] - 1e-4:
                now = top
            else:
                size /= 2
        if best is None or now[0][0] < best[0][0]:
            best = now
    # How much worse the best place more than three metres away is: small means the line does not settle it.
    rival = min((g[0][0] for g in grid if math.hypot(g[1] - best[1], g[2] - best[2]) > 3), default=99)
    return {"dx": best[1], "dy": best[2], "h": best[3], "turn": best[0][1] * STEP, "before": before, "after": best[0][0], "rival": rival}
