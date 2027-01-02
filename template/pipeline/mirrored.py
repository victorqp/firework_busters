"""Fronts read from photos against the survey: where the ground floor stands back is where the door is, and no window hangs there.

Houses in a row are often each other's mirror image, and a front that was read from a photo of the neighbour is easily given the
wrong way round. The hollow for the door was surveyed (see hollows.py), so it decides: a front whose windows are in the hollow
while those of its mirror image are not is turned round, and a bay that is a little too far over it moves to its edge.
Only for hollows as wide as a porch: below a wider one there are windows too, and the door may be beside it.
"""
import copy

from fronts import whole, front

SOLID = ("window", "box", "garage", "shutter", "frenchwindow")


def flip(layout):
    w = layout["width"]
    return {**layout, "parts": [[p[0], round(w - p[1] - p[3], 2), *p[2:]] if p[0] != "aside" else p for p in layout["parts"]]}


def hollow(b):
    """From where to where the hollow reaches along the front, in parts of its whole width; None when it is not in the front."""
    f, span = front(b, (0, 0)), whole(b, (0, 0))
    if not f or not span or span[1] - span[0] < 3:
        return None
    (ax, ay), (cx, cy), _, (nx, ny) = f
    ux, uy, best = -ny, nx, None
    for flat, *_ in b["i"]:
        x = y = 0
        at, back = [], []
        for i in range(0, len(flat), 2):
            x, y = x + flat[i], y + flat[i + 1]
            at.append((x / 100 - ax) * ux + (y / 100 - ay) * uy)
            back.append(-((x / 100 - ax) * nx + (y / 100 - ay) * ny))
        if -2.5 < min(back) < 4 and max(at) - min(at) < 2.3:
            s = (min(at) - span[0]) / (span[1] - span[0]), (max(at) - span[0]) / (span[1] - span[0])
            if best is None or s[1] - s[0] > best[1] - best[0]:
                best = s
    return best


def settle(chunks, book, fronts):
    """Gives (layouts, fronts) in which every front agrees with the surveyed hollow."""
    book, fronts, turned, moved = dict(book), dict(fronts), [], []
    for c in chunks.values():
        for b in c["buildings"]:
            name = fronts.get(b["id"])
            if name not in book or not b.get("i") or b.get("d", -1) < 0 or any(p[0] == "recess" for p in book[name]["parts"]):
                continue
            h = hollow(b)
            if not h:
                continue
            l = book[name]
            lo, hi = h[0] * l["width"], h[1] * l["width"]
            over = lambda q: sum(max(0, min(hi, p[1] + p[3]) - max(lo, p[1])) for p in q["parts"] if p[0] in SOLID and p[2] < 2 and p[3] > .7)
            other = flip(l)
            at_end = lo < .35 or hi > l["width"] - .35  # in the middle its mirror image has it in the middle as well
            if at_end and over(l) > .9 and over(other) < over(l) - .7:
                l, name = other, f"{name} turned"
                turned.append(b["id"])
                book[name] = l
            # A column of windows that stands a little over the edge.
            shifts = {}
            for p in l["parts"]:
                if p[0] in SOLID and p[2] < 2 and p[3] > .7 and min(hi, p[1] + p[3]) - max(lo, p[1]) > .1:
                    s = hi - p[1] if p[1] + p[3] / 2 > (lo + hi) / 2 else lo - p[1] - p[3]
                    if abs(s) < 1.6 and p[1] + s > -.05 and p[1] + p[3] + s < l["width"] + .05:
                        shifts[(p[1], p[3])] = round(s, 2)
            if shifts:
                l = copy.deepcopy(l)
                for p in l["parts"]:
                    for (x, w), s in shifts.items():
                        if abs(p[1] - x) < .12 and abs(p[3] - w) < .3:
                            p[1] = round(p[1] + s, 2)
                            break
                name = f"{name} at {round(lo * 100)}"
                book[name] = l
                moved.append(b["id"])
            fronts[b["id"]] = name
    used = set(fronts.values())
    print(f"fronts from photos against the surveyed hollows: {len(turned)} turned round, {len(moved)} moved to the edge")
    return {k: v for k, v in book.items() if k in used}, fronts, turned
