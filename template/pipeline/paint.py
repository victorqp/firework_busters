"""Choose the final colours per building from photo and aerial evidence, helped by the neighbours in the same row."""
import json
import math
from collections import defaultdict

import numpy as np
from shapely import STRtree
from shapely.geometry import MultiPoint

from looks import hsv


def _rgb(text):
    return np.array([int(text[i:i + 2], 16) for i in (1, 3, 5)], float)


CLOSE = 45  # colours this near to each other are the same brick in different light


def _main(colours, weights):
    """Largest group of similar colours: (its median, which ones belong to it)."""
    pool, weights = np.array(colours), np.array(weights)
    near = np.abs(pool[:, None] - pool[None]).max(-1) < CLOSE
    best = near[(near * weights).sum(1).argmax()]
    return np.median(pool[best], 0), best


def _photo_colour(walls):
    """(wall, ground floor, confidence) from the best photographed wall, or None when it cannot be trusted."""
    best = None
    for w in walls.values():
        score = w["seen"] * min(1, w["clear"] * 1.6) * (0.7 + 0.1 * w["views"]) * min(1, w["size"][0] / 5)
        if w["seen"] < 0.5 or w["clear"] < 0.33:
            continue
        colour = _rgb(w["wall"])
        h, s, _ = hsv(colour[None])
        # Mostly hedge: green, unless several complete views agree.
        if 55 < h[0] < 175 and s[0] > 0.12 and not (w["views"] >= 2 and w["seen"] > 0.95 and s[0] < 0.25):
            continue
        if best is None or score > best[2]:
            best = (np.asarray(shaded(colour)), np.asarray(shaded(_rgb(w["base"]))), score)
    return best


def _terraces(buildings, outlines):
    """Groups of houses built wall to wall in the same year; a detached house is a group of its own."""
    ids = [k for k, b in buildings.items() if b[3] >= SHED]
    shapes = [MultiPoint(outlines[k]).convex_hull for k in ids]
    tree, links = STRtree(shapes), defaultdict(list)
    for i, k in enumerate(ids):
        for j in tree.query(shapes[i], predicate="dwithin", distance=0.4):
            if j != i and abs(buildings[ids[j]][2] - buildings[k][2]) <= 1:
                links[k].append(ids[j])
    groups, seen = [], set()
    for k in ids:
        if k in seen:
            continue
        seen.add(k)
        group = [k]
        for m in group:  # grows while it is walked
            for n in links[m]:
                if n not in seen:
                    seen.add(n)
                    group.append(n)
        groups.append(group)
    return groups, links


SHED = 3.6  # lower buildings follow the house they belong to


def layouts(path):
    """Fronts that were measured in photos: name -> width of the front and its parts, and which house has which."""
    book = json.loads(path.read_text()) if path.exists() else {}
    return book.get("layouts", {}), book.get("fronts", {}), book.get("tints", {})


def styles(buildings, outlines, path):
    """id -> style name, from the looks noted by eye. Rows nobody could see follow a seen row of the same age nearby."""
    if not path.exists():
        return {}, {}
    book = json.loads(path.read_text())
    out, rows = {}, []
    groups, _ = _terraces(buildings, outlines)
    for group in groups:
        name = next((book["rows"][k] for k in group if k in book["rows"]), None)
        if name:
            rows.append((group, name))
            out.update((k, name) for k in group)
    for group in groups:
        if group[0] in out or len(group) < 3:
            continue
        x, y, year, _ = buildings[group[0]]
        near = [(math.hypot(x - buildings[k][0], y - buildings[k][1]), name) for seen, name in rows for k in seen[:1]
                if abs(buildings[k][2] - year) <= 1]
        d, name = min(near, default=(1e9, None))
        if d < 160:
            out.update((k, name) for k in group)
    out.update((k, name) for k, name in book.get("houses", {}).items() if k in buildings)  # exceptions within a row
    return out, book["styles"]


BRICKS = [(1, .62, .54), (1, .70, .60), (1, .78, .67), (1, .80, .70), (1, .86, .73)]  # red, red-brown, brown, grey-brown, yellowish


def aged(colour, x, y, year):
    """The brick of an old house without the light it was photographed in. Narrow streets are lit by the blue sky and by
    trees, and half an old town came out blue, purple or olive; brick of before 1950 never is. Light walls are plaster or
    paint, which may have any colour."""
    r, g, b = c = np.asarray(colour, float)
    if c.max() > 175:
        return colour
    if year >= 1950:
        # New houses come in every shade from white to black, but blue, violet or green brick is the sky and the trees in it.
        h, s, v = (float(q[0]) for q in hsv(c[None]))
        if not (62 < h < 325 or 48 < h <= 62 and v < .6) or s < .05:  # dark yellow is olive
            return colour
        grey = c @ (.3, .59, .11)
        return grey * np.array([1.02, 1, .97]) + (c - grey) * .12
    off = max(0, b / max(r, 1) - .82, g / max(r, 1) - .92)
    if not off:
        return colour
    # Houses built together share a brick.
    brick = np.array(BRICKS[(year * 7 + int(x // 18) * 3 + int(y // 18) * 5) % len(BRICKS)])
    light = c @ (.3, .59, .11)
    clean = np.clip(brick * light * 1.06 / (brick @ (.3, .59, .11)), 0, 255)
    return c + (clean - c) * min(1, .55 + off * 3)


def shaded(colour):
    """Undo hard sunlight when there was no other photo: pale orange or ochre is brick that is redder and darker."""
    c = np.asarray(colour, float)
    h, s, v = (float(x[0]) for x in hsv(c[None]))
    if not (v > .72 and 16 < h < 44 and s > .18):
        return colour
    v, s, h = v * .74, min(.62, s * 1.3), h - 9
    return np.array([v * 255 * (1 - s) + (v * 255 - v * 255 * (1 - s)) * max(0, min(1, abs((h / 60 + k) % 6 - 3) - 1)) for k in (0, 4, 2)])


def paint(buildings, outlines, raw):
    """buildings: id -> (x, y, year, height); outlines: id -> points. Returns id -> (wall, base, roof, flat roof, source)."""
    def read(name):
        path = raw / name
        return json.loads(path.read_text()) if path.exists() else {}
    photos = {k: c for k, w in read("looks.json").items() if k in buildings and (c := _photo_colour(w))}
    roofs = read("roofs.json")
    walls = {}
    groups, links = _terraces(buildings, outlines)
    for group in groups:
        have = [k for k in group if k in photos]
        if not have:
            continue
        if len(group) == 1:
            walls[group[0]] = (photos[group[0]][0], photos[group[0]][1], "photo")
            continue
        # A terrace has one colour; houses that differ are taken for photo errors.
        colour, inside = _main([photos[k][0] for k in have], [photos[k][2] for k in have])
        fits = [k for k, ok in zip(have, inside) if ok]
        two = [k for k in fits if np.abs(photos[k][1] - photos[k][0]).max() >= 28]
        base = _main([photos[k][1] for k in two], [photos[k][2] for k in two])[0] if len(two) >= max(2, len(fits) / 2) else colour
        for k in group:
            walls[k] = (colour, base, "terrace")
        # Solid evidence for another colour: at least three clearly photographed houses side by side agree on it.
        rest = [k for k, ok in zip(have, inside) if not ok and photos[k][2] > 0.6]
        while len(rest) >= 3:
            other, same = _main([photos[k][0] for k in rest], [photos[k][2] for k in rest])
            alike = {k for k, ok in zip(rest, same) if ok}
            for start in list(alike):
                block, edge = {start}, [start]
                while edge:
                    edge = [n for e in edge for n in links[e] if n in alike and n not in block and not block.add(n)]
                if len(block) >= 3:
                    for k in block:
                        walls[k] = (other, other, "terrace, second colour")
            rest = [k for k in rest if k not in alike]

    grid = defaultdict(list)
    for k in walls:
        grid[int(buildings[k][0] // 60), int(buildings[k][1] // 60)].append(k)
    out = {}
    for k, (x, y, year, height) in buildings.items():
        found = walls.get(k)
        if not found:
            # Sheds follow the nearest house; houses without photos follow one of the same age and height.
            shed = height < SHED
            near = [(math.hypot(x - buildings[n][0], y - buildings[n][1]), n) for i in range(-2, 3) for j in range(-2, 3)
                    for n in grid[int(x // 60) + i, int(y // 60) + j]
                    if shed or (abs(buildings[n][2] - year) <= 1 and abs(buildings[n][3] - height) < 1.6)]
            d, n = min(near, default=(1e9, None))
            found = (walls[n][0], walls[n][0], "shed" if shed else "similar house") if d < (40 if shed else 110) else (None, None, "guess")
        if found[0] is not None:
            found = (aged(found[0], x, y, year), aged(found[1], x, y, year), found[2])
        roof = roofs.get(k, {})
        out[k] = (found[0], found[1], roof.get("slope") or roof.get("flat"), roof.get("flat") or roof.get("slope"), found[2])
    return out


def lift(colour):
    """Even out exposure: shade is brightened, hard sunlight toned down and given its colour back."""
    c = np.clip(np.asarray(colour, float), 0, 255) / 255
    v = c.max()
    target = 0.2 + 0.62 * v
    grey = c.mean()
    rich = 1 + 0.5 * max(0, v - 0.55)  # overexposure washes colours out
    c = np.clip(grey + (c - grey) * rich, 0.02, 1)
    return c * target / max(c.max(), 0.05) * 255


def palette(colours, size=256):
    """Few shared colours, so a building only needs small numbers. No colour is off by more than a few steps."""
    pts = np.array(colours, float).round()
    kinds, back = np.unique(pts, axis=0, return_inverse=True)
    back = back.ravel()
    # Start from colours that are far apart, so that rare ones keep a place of their own.
    centres = [kinds[0]]
    gap = ((kinds - kinds[0]) ** 2).sum(1)
    while len(centres) < min(size, len(kinds)) and gap.max() > 9:
        centres.append(kinds[gap.argmax()])
        gap = np.minimum(gap, ((kinds - centres[-1]) ** 2).sum(1))
    centres = np.array(centres)
    near = np.stack([((kinds - c) ** 2).sum(1) for c in centres]).argmin(0)
    worst = np.abs(kinds - centres[near]).max()
    print(f"palette: {len(centres)} colours for {len(kinds)}, largest error {worst:.0f}/255")
    return centres, near[back]
