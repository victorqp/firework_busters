"""Derive each building's look (wall colours, frames, windows, door) from its small rectified wall pictures.

Usage: python looks.py regions/<region>.json   -> data/raw/<id>/looks.json
"""
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
K = 10  # pixels per metre


def hsv(a):
    a = a.astype(float) / 255
    hi, lo = a.max(-1), a.min(-1)
    d = hi - lo + 1e-9
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    h = np.where(hi == r, (g - b) / d % 6, np.where(hi == g, (b - r) / d + 2, (r - g) / d + 4)) * 60
    return h, d / (hi + 1e-9), hi


def unusable(a):
    """Vegetation, sky and missing pixels."""
    h, s, v = hsv(a)
    plant = (h > 55) & (h < 165) & (s > 0.16) & (v < 0.75)
    return plant | (a.sum(-1) == 0) | ((v > 0.93) & (s < 0.12))


def shift_to(ref, img, reach=9):
    """Small offset that lines two pictures of the same wall up, from their edges."""
    def edges(a):
        g = a.astype(float).mean(-1)
        e = np.abs(np.diff(g, axis=0, prepend=g[:1])) + np.abs(np.diff(g, axis=1, prepend=g[:, :1]))
        return np.minimum(e, 60) - np.minimum(e, 60).mean()
    a, b = edges(ref), edges(img)
    best, at = -np.inf, (0, 0)
    for dy in range(-6, 7):
        for dx in range(-reach, reach + 1):
            p = a[max(0, dy):a.shape[0] + min(0, dy), max(0, dx):a.shape[1] + min(0, dx)]
            q = b[max(0, -dy):b.shape[0] + min(0, -dy), max(0, -dx):b.shape[1] + min(0, -dx)]
            if p.size < 100:
                continue
            score = (p * q).mean()
            if score > best:
                best, at = score, (dy, dx)
    return at


def combine(views):
    """Median over the aligned views, ignoring plants and sky. Returns picture and how often each pixel was seen."""
    views = sorted(views, key=lambda a: unusable(a).mean())
    ref = views[0]
    stack = [np.where(unusable(ref)[..., None], np.nan, ref.astype(float))]
    for v in views[1:]:
        if v.shape != ref.shape:
            continue
        dy, dx = shift_to(ref, v)
        moved = np.full(ref.shape, np.nan)
        src = np.where(unusable(v)[..., None], np.nan, v.astype(float))
        h, w = ref.shape[:2]
        moved[max(0, dy):h + min(0, dy), max(0, dx):w + min(0, dx)] = src[max(0, -dy):h + min(0, -dy), max(0, -dx):w + min(0, -dx)]
        stack.append(moved)
    stack = np.array(stack)
    seen = np.isfinite(stack[..., 0]).sum(0)
    with np.errstate(all="ignore"):
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            pic = np.nanmedian(stack, 0)
    return pic, seen


def main_colour(pix):
    """Centre of the most common colour."""
    if len(pix) < 15:
        return None, 0
    q = (pix // 24).astype(int)
    keys, inv, count = np.unique(q, axis=0, return_inverse=True, return_counts=True)
    inv = inv.ravel()
    # Add neighbouring bins, so noise around a bin edge does not split the peak.
    near = (np.abs(keys[:, None] - keys[None]).max(-1) <= 1)
    top = (near * count).sum(1).argmax()
    mask = near[top][inv]
    return np.median(pix[mask], 0), mask.mean()


def regions(mask, least):
    """Bounding boxes and fill of connected areas."""
    h, w = mask.shape
    seen = np.zeros_like(mask)
    out = []
    for y0, x0 in zip(*np.nonzero(mask)):
        if seen[y0, x0]:
            continue
        stack, cells = [(y0, x0)], []
        seen[y0, x0] = True
        while stack:
            y, x = stack.pop()
            cells.append((y, x))
            for a, b in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= a < h and 0 <= b < w and mask[a, b] and not seen[a, b]:
                    seen[a, b] = True
                    stack.append((a, b))
        if len(cells) >= least:
            c = np.array(cells)
            (t, l), (b, r) = c.min(0), c.max(0) + 1
            out.append((l, t, r, b, len(cells) / ((r - l) * (b - t))))
    return out


def look(views):
    pic, seen = combine(views)
    h, w = seen.shape
    ok = seen > 0
    split = max(0, h - 27)  # the ground floor often has another material
    upper, share = main_colour(pic[:split][ok[:split]]) if split > 10 else (None, 0)
    ground_rows = slice(split, max(split + 5, h - 17))  # above the roofs of parked cars
    lower, low_share = main_colour(pic[ground_rows][ok[ground_rows]])
    if upper is None:
        upper, share = lower, low_share
    if upper is None:
        return None
    if lower is None or low_share < 0.25 or np.abs(lower - upper).max() < 28:
        lower = upper
    wall = np.where(np.arange(h)[:, None, None] < split, upper, lower)
    with np.errstate(invalid="ignore"):
        differs = ok & (np.abs(np.nan_to_num(pic) - wall).max(-1) > 34)
    # Close one-pixel gaps (glazing bars).
    m = differs
    for axis in (0, 1):
        m = m | (np.roll(m, 1, axis) & np.roll(m, -1, axis))
    openings, frames = [], []
    for l, t, r, b, fill in regions(m, 25):
        bw, bh = (r - l) / K, (b - t) / K
        if not (0.4 <= bw <= 5 and 0.5 <= bh <= 3 and fill > 0.55):
            continue
        inner = pic[t + 1:b - 1, l + 1:r - 1].reshape(-1, 3)
        inner = inner[np.isfinite(inner[:, 0])]
        if not len(inner):
            continue
        kind = "door" if h - b < 9 and bh > 1.7 and bw < 1.6 else "window"
        openings.append([kind, round(l / K, 1), round((h - b) / K, 1), round(bw, 1), round(bh, 1)])
        edge = np.concatenate([pic[t, l:r], pic[b - 1, l:r], pic[t:b, l], pic[t:b, r - 1]])
        frames.append(edge[np.isfinite(edge[:, 0])])
    frame, _ = main_colour(np.concatenate(frames)) if frames else (None, 0)
    hexa = lambda c: "#%02x%02x%02x" % tuple(int(round(v)) for v in c)
    return {"wall": hexa(upper), "base": hexa(lower), "frame": hexa(frame) if frame is not None else None,
            "openings": openings, "views": len(views), "seen": round(float(ok.mean()), 2),
            "size": [round(w / K, 1), round(h / K, 1)], "clear": round(float(share), 2)}, pic


def load(region):
    walls = defaultdict(list)
    for f in sorted((ROOT / "data" / "raw" / region / "facades").glob("*.png")):
        key, wall, _ = f.stem.split("_", 2)
        walls[key, int(wall)].append(f)
    return walls


def main():
    region = json.loads(Path(sys.argv[1]).read_text())["id"]
    out = defaultdict(dict)
    for (key, wall), files in load(region).items():
        found = look([np.asarray(Image.open(f).convert("RGB")) for f in files])
        if found:
            out[key][wall] = found[0]
    (ROOT / "data" / "raw" / region / "looks.json").write_text(json.dumps(out))
    print(f"{len(out)} buildings")


if __name__ == "__main__":
    main()
