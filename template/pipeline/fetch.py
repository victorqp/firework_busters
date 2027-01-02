"""Download the raw open data for one region into data/raw/<region id>/.

Usage: python fetch.py regions/<region>.json

A region's area is either a list of CBS neighbourhood codes, or
{"type": "radius", "address": "..."} / {"type": "radius", "center": [lon, lat]}
together with "radiusMeters". All coordinates are stored in EPSG:28992 (metres).
Finished files are kept, so an interrupted run can simply be started again.
"""
import json
import sys
import time
import urllib.parse
from pathlib import Path

from pyproj import Transformer
from shapely.geometry import Point, mapping, shape
from shapely.ops import unary_union

from cities import ADAPTERS
from net import get

ROOT = Path(__file__).resolve().parents[2]
RD = "http://www.opengis.net/def/crs/EPSG/0/28992"
CBS = "https://api.pdok.nl/cbs/wijken-en-buurten-2026/ogc/v1/collections/buurten/items"
BGT = "https://api.pdok.nl/kadaster/bgt/ogc/v1/collections"
BAG = "https://api.pdok.nl/kadaster/bag/ogc/v2/collections/verblijfsobject/items"
BAG3D = "https://api.3dbag.nl/collections/pand/items"
GEOCODER = "https://api.pdok.nl/bzk/locatieserver/search/v3_1/free"
OVERPASS = "https://overpass-api.de/api/interpreter"
BGT_LAYERS = [
    "wegdeel", "ondersteunendwegdeel", "begroeidterreindeel", "onbegroeidterreindeel",
    "waterdeel", "ondersteunendwaterdeel", "overbruggingsdeel", "scheiding_lijn",
    "scheiding_vlak", "overigbouwwerk", "paal", "bord", "bak", "kast",
    "straatmeubilair", "vegetatieobject_punt", "openbareruimtelabel",
    # Small things that make a street look real: gullies and manholes, stoops, steps and awnings, hedges, gutters, tram masts.
    "put", "gebouwinstallatie", "vegetatieobject_vlak", "vegetatieobject_lijn", "weginrichtingselement_lijn",
    "weginrichtingselement_vlak", "mast", "pand", "pand_nummeraanduiding", "spoor",
]
PARCELS = "https://api.pdok.nl/kadaster/brk-kadastrale-kaart/ogc/v1/collections/perceel/items"
EINDHOVEN = "https://data.eindhoven.nl/api/explore/v2.1/catalog/datasets"
EINDHOVEN_SETS = [
    "bomen", "data-openbare-verlichting", "ndw-verkeersborden-eindhoven", "zitbanken0",
    "afvalbakken0", "openbaar-groen0", "speeltoestellen", "oplaadpalen", "locaties-verkeerlichten",
]


def resolve_area(cfg):
    area = cfg["area"]
    if area["type"] == "buurten":
        shapes = []
        for code in area["codes"]:
            query = urllib.parse.urlencode({"f": "json", "crs": RD, "bu_code": code})
            features = [f for f in get(f"{CBS}?{query}")["features"] if f["properties"]["bu_code"] == code]
            if not features:
                raise SystemExit(f"Neighbourhood {code} not found")
            shapes.append((features[0]["properties"]["bu_naam"], shape(features[0]["geometry"])))
    else:
        if "center" in area:
            to_rd = Transformer.from_crs(4326, 28992, always_xy=True)
            x, y = to_rd.transform(*area["center"])
        else:
            query = urllib.parse.urlencode({"q": area["address"], "rows": 1, "fl": "weergavenaam,centroide_rd"})
            docs = get(f"{GEOCODER}?{query}")["response"]["docs"]
            if not docs:
                raise SystemExit(f"Address not found: {area['address']}")
            x, y = map(float, docs[0]["centroide_rd"][6:-1].split())
        shapes = [(cfg["name"], Point(x, y).buffer(area["radiusMeters"]))]
    return shapes


def compact(feature):
    """Drop empty and bookkeeping properties and round to centimetres; responses are ~16 kB per feature."""
    def rounded(coords):
        return [rounded(c) if isinstance(c, list) else round(c, 2) for c in coords]
    props = {k: v for k, v in feature["properties"].items()
             if v is not None and not k.endswith(("_codespace", "_leeg", "_datum", "_date", "_registratie"))}
    geometry = feature["geometry"]
    return {"type": "Feature", "id": feature.get("id"), "properties": props,
            "geometry": {"type": geometry["type"], "coordinates": rounded(geometry["coordinates"])}}


def fetch_ogc(url, bbox, moment=True):
    query = urllib.parse.urlencode({
        "f": "json", "limit": 1000, "crs": RD, "bbox-crs": RD, "bbox": ",".join(f"{v:.1f}" for v in bbox),
        # Without a moment in time the BGT also returns every superseded version of each object.
        **({"datetime": time.strftime("%Y-%m-%dT00:00:00Z", time.gmtime())} if moment else {})})
    url, out = f"{url}?{query}", []
    while url:
        page = get(url)
        out += [compact(f) for f in page["features"]
                if f["geometry"] and not f["properties"].get("eind_registratie")]
        url = next((link["href"] for link in page["links"] if link["rel"] == "next"), None)
    return out


def fetch_3dbag(bbox, step=250):
    """Query in small cells; the API gets slow with large offsets."""
    found, meta = {}, None
    x = bbox[0]
    while x < bbox[2]:
        y = bbox[1]
        while y < bbox[3]:
            cell = f"{x:.0f},{y:.0f},{min(x + step, bbox[2]):.0f},{min(y + step, bbox[3]):.0f}"
            url = f"{BAG3D}?bbox={cell}&limit=100"
            while url:
                page = get(url)
                meta = page.get("metadata", meta)
                for feature in page["features"]:
                    # Vertices are quantised per response, so keep the transform with each feature.
                    feature["transform"] = page["metadata"]["transform"]
                    found[feature["id"]] = feature
                url = next((link["href"] for link in page["links"] if link["rel"] == "next"), None)
            y += step
        x += step
    return list(found.values())


def fetch_eindhoven(dataset, bbox_ll):
    w, s, e, n = bbox_ll
    ring = f"POLYGON(({w} {s},{e} {s},{e} {n},{w} {n},{w} {s}))"
    where = f"within(geo_point_2d, geom'{ring}')"
    return get(f"{EINDHOVEN}/{dataset}/exports/json?" + urllib.parse.urlencode({"where": where}))


def fetch_osm(bbox_ll):
    w, s, e, n = bbox_ll
    box = f"({s},{w},{n},{e})"
    query = (f"[out:json][timeout:90];(way[highway]{box};way[railway]{box};node[amenity]{box};way[amenity]{box};"
             f"node[shop]{box};way[shop]{box};way[leisure]{box};node[highway=bus_stop]{box};"
             f"relation[route=bus]{box};);out body geom;")
    return get(OVERPASS, data=urllib.parse.urlencode({"data": query}).encode())


def fetch_stops(bbox_ll):
    """Bus and tram stops, platforms, pedestrian crossings and entrances."""
    w, s, e, n = bbox_ll
    b = f"({s},{w},{n},{e})"
    keys = "".join(f"{k}{b};" for k in ("node[highway=crossing]", "node[highway=bus_stop]", "node[railway=tram_stop]", "node[public_transport=platform]",
                                        "way[highway=platform]", "way[railway=platform]", "way[public_transport=platform]", "node[entrance]"))
    return get(OVERPASS, data=urllib.parse.urlencode({"data": f"[out:json][timeout:90];({keys});out body geom;"}).encode())


def fetch_places(bbox_ll):
    """Shops, restaurants, bars, gyms and so on, to give their buildings a front of their own."""
    w, s, e, n = bbox_ll
    keys = "".join(f"nwr[{k}]({s},{w},{n},{e});" for k in ("shop", "office", "tourism", "healthcare", "craft"))
    some = (f'nwr[amenity~"^(restaurant|cafe|fast_food|food_court|ice_cream|bar|pub|nightclub|biergarten|pharmacy|doctors|dentist|clinic|hospital|veterinary|bank|police|post_office|townhall|courthouse|'
            f'cinema|theatre|library|arts_centre|community_centre|place_of_worship|casino|school|childcare|kindergarten|college|university)$"]({s},{w},{n},{e});'
            f'nwr[leisure~"^(fitness_centre|sports_centre|sports_hall|dance|bowling_alley|swimming_pool)$"]({s},{w},{n},{e});')
    return get(OVERPASS, data=urllib.parse.urlencode({"data": f"[out:json][timeout:90];({keys}{some});out tags center;"}).encode())


def main():
    cfg = json.loads(Path(sys.argv[1]).read_text())
    raw = ROOT / "data" / "raw" / cfg["id"]
    raw.mkdir(parents=True, exist_ok=True)
    failed = []

    def save(name, producer):
        path = raw / f"{name}.json"
        if path.exists():
            print(f"{name}: cached", flush=True)
            return
        started = time.time()
        try:
            result = producer()
        except Exception as err:  # one unavailable source must not discard the others
            failed.append(name)
            print(f"{name}: FAILED {err!r}", flush=True)
            return
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(result))
        tmp.rename(path)
        size = len(result) if isinstance(result, list) else len(result.get("elements", result))
        print(f"{name}: {size} items, {path.stat().st_size / 1e6:.1f} MB, {time.time() - started:.0f}s", flush=True)

    shapes = resolve_area(cfg)
    area = unary_union([s for _, s in shapes]).buffer(cfg.get("bufferMeters", 0))
    bbox = area.bounds
    to_ll = Transformer.from_crs(28992, 4326, always_xy=True)
    corners = [to_ll.transform(x, y) for x in bbox[::2] for y in bbox[1::2]]
    bbox_ll = (min(c[0] for c in corners), min(c[1] for c in corners),
               max(c[0] for c in corners), max(c[1] for c in corners))
    (raw / "area.json").write_text(json.dumps({
        "bbox": bbox, "bboxLonLat": bbox_ll, "area": mapping(area),
        "neighbourhoods": [{"name": n, "geometry": mapping(s)} for n, s in shapes]}))
    print(f"area {area.area / 1e6:.2f} km2, bbox {[round(v) for v in bbox]}", flush=True)

    for layer in BGT_LAYERS:
        save(f"bgt_{layer}", lambda: fetch_ogc(f"{BGT}/{layer}/items", bbox))
    save("bag_verblijfsobject", lambda: fetch_ogc(BAG, bbox, moment=False))
    save("bag_ligplaats", lambda: fetch_ogc(BAG.replace("verblijfsobject", "ligplaats"), bbox, moment=False))
    save("parcels", lambda: fetch_ogc(PARCELS, bbox, moment=False))
    if cfg.get("cityAdapter") == "eindhoven":
        for dataset in EINDHOVEN_SETS:
            save(f"city_{dataset}", lambda: fetch_eindhoven(dataset, bbox_ll))
    if cfg.get("cityAdapter") in ADAPTERS:
        for name, rows in ADAPTERS[cfg["cityAdapter"]](bbox_ll).items():
            save(name, lambda: rows)
    save("osm", lambda: fetch_osm(bbox_ll))
    save("osm_places", lambda: fetch_places(bbox_ll))
    save("osm_stops", lambda: fetch_stops(bbox_ll))
    save("3dbag", lambda: fetch_3dbag(bbox))
    if failed:
        raise SystemExit(f"Failed sources (run again to retry): {', '.join(failed)}")


if __name__ == "__main__":
    main()
