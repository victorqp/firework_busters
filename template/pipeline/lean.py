"""The last touch on a map: what can be left out without anybody seeing it."""


def lean(chunks):
    """Corners of buildings that no wall or roof uses any more, or that are there twice. Returns how many went."""
    gone = 0
    for c in chunks.values():
        for b in c["buildings"]:
            v, new, number, seen = b["v"], [], {}, {}
            opened = {p for k in b.get("k") or [] for p in k}  # the ends of an opening are known by their own number
            for face in (f for g in ("w", "r") for f in b[g]):
                for ring in face:
                    for i, k in enumerate(ring):
                        if k not in number:
                            at = (*v[k * 3:k * 3 + 3], k if k in opened else -1)
                            if at not in seen:
                                seen[at] = len(new) // 3
                                new += at[:3]
                            number[k] = seen[at]
                        ring[i] = number[k]
            if b.get("k"):
                b["k"] = [[number[p], number[q]] for p, q in b["k"] if p in number and q in number]
            gone += (len(v) - len(new)) // 3
            b["v"] = new
    return gone


def no_walking(ways, elements, to_rd, origin):
    """Marks roads where nobody may walk: a fifth part, 1. People in the game use the side of every other street."""
    from shapely import STRtree
    from shapely.geometry import LineString
    shut = [LineString([to_rd(p["lon"], p["lat"]) for p in e["geometry"]]) for e in elements
            if e["type"] == "way" and len(e.get("geometry") or []) > 1 and "highway" in (t := e.get("tags") or {})
            and (t.get("foot") in ("no", "use_sidepath") or t.get("motorroad") == "yes")]
    tree, n = STRtree(shut or [LineString([(0, 0), (1, 1)])]), 0
    for w in ways:
        del w[4:]
        if w[0] != "car":
            continue
        x = y = 0
        line = []
        for i in range(0, len(w[3]), 2):
            x, y = x + w[3][i], y + w[3][i + 1]
            line.append((x / 100 + origin[0], y / 100 + origin[1]))
        line = LineString(line)
        near = tree.query(line.interpolate(.5, normalized=True), predicate="dwithin", distance=.3) if shut else []
        if any(line.hausdorff_distance(shut[i].intersection(line.buffer(2))) < 3 for i in near if not shut[i].intersection(line.buffer(2)).is_empty):
            w.append(1)
            n += 1
    return n
