"""Large roofs on posts. The register calls the roof of a petrol station an awning, as if it hung on a wall; OpenStreetMap knows that
there is a petrol station, and the laser scan how high its roof is. Prop "fuel" is [outline, height in cm, brand], "canopy" [outline, height]."""
import math

from shapely.geometry import Polygon


def _ring(flat):
    x = y = 0
    out = []
    for i in range(0, len(flat), 2):
        x, y = x + flat[i], y + flat[i + 1]
        out.append((x / 100, y / 100))
    return out


def stations(chunks, origin, elements, to_rd, heights):
    pumps = []
    for e in elements:
        t = e.get("tags") or {}
        if t.get("amenity") == "fuel":
            g = e if "lon" in e else e.get("center") or (e.get("geometry") or [None])[0]
            if g:
                x, y = to_rd(g["lon"], g["lat"])
                pumps.append((x - origin[0], y - origin[1], t.get("brand") or t.get("name") or ""))
    made = posts = 0
    for c in chunks.values():
        props, new = c["props"], {"fuel": [], "canopy": []}
        for kind in ("awning", "canopy"):
            keep = []
            for a in props.get(kind, []):
                ring = _ring(a[0])
                p = Polygon(ring).buffer(0) if len(ring) > 2 else Polygon()
                brand = next((b for x, y, b in pumps if p.area > 60 and math.hypot(p.centroid.x - x, p.centroid.y - y) < 40), None)
                if p.area <= 60 or (kind == "canopy" and brand is None):
                    keep.append(a)
                    continue
                m = p.representative_point()
                high = heights.above(m.x + origin[0], m.y + origin[1]) if heights else float("nan")
                high = round(high * 100) if high == high and 2.5 < high < 9 else 480
                new["canopy" if brand is None else "fuel"].append([a[0], high] + ([] if brand is None else [brand]))
            if kind in props:
                props[kind] = keep
        for kind, rows in new.items():
            if rows:
                props[kind] = props.get(kind, []) + rows
        made, posts = made + len(new["fuel"]), posts + len(new["canopy"])
    print(f"petrol stations: {made}; other large roofs on posts: {posts}")
