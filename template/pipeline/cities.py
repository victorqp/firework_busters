"""Data of single municipalities, brought into one form for build.py.

Every city publishes its trees and planting under other names. An adapter here turns them into two lists:
  city_bomen            {"geo_shape": {"geometry": <point>}, "hoogte": "9-12 m.", "boomsoort": "Tilia europaea"}
  city_openbaar-groen0  {"geo_shape": {"geometry": <polygon>}, "categorie": "Haag" | "Bloeiheesters" | ..., "streef_hoogte": cm}
Coordinates are longitude and latitude. To add a city, write such a function and name it in ADAPTERS; then
"cityAdapter": "<name>" in a region file uses it. Without one the national map does the work.
"""
import urllib.parse

from net import get


def arcgis(url, bbox_ll):
    """All features of an ArcGIS layer within a box, as [attributes, GeoJSON geometry]."""
    out, offset = [], 0
    while True:
        page = get(f"{url}/query?" + urllib.parse.urlencode({
            "f": "geojson", "where": "1=1", "outFields": "*", "outSR": 4326, "inSR": 4326, "geometry": ",".join(map(str, bbox_ll)),
            "geometryType": "esriGeometryEnvelope", "resultOffset": offset, "resultRecordCount": 1000}))
        rows = page.get("features", [])
        out += [(f["properties"], f["geometry"]) for f in rows if f.get("geometry")]
        if len(rows) < 1000 and not page.get("properties", {}).get("exceededTransferLimit"):
            return out
        offset += len(rows)


def delft(bbox_ll):
    """Trees, hedges and planting, CC BY 4.0: name Gemeente Delft in the credits."""
    base = "https://services3.arcgis.com/j07voPd56xoB4c87/arcgis/rest/services/"
    trees = [{"geo_shape": {"geometry": g}, "hoogte": p.get("HOOGTE") or "", "boomsoort": p.get("BOOMSORTIMENT") or ""}
             for p, g in arcgis(base + "Bomen%20in%20beheer%20door%20gemeente%20Delft/FeatureServer/0", bbox_ll)]
    green = []
    for p, g in arcgis(base + "hagen/FeatureServer/0", bbox_ll):
        group = p.get("BEHEERGROEP") or ""
        green.append({"geo_shape": {"geometry": g}, "categorie": "Haag", "streef_hoogte": 170 if "hoger" in group else 125 if "1,5" in group else 85})
    kinds = {"Heesters": "Bloeiheesters", "Bosplantsoen": "Bosplantsoen", "Vaste planten": "Vaste planten extensief", "Bpl": "Bosplantsoen", "Bodembedekkers": "Bodembedekkers"}
    for p, g in arcgis(base + "beplantingen/FeatureServer/10", bbox_ll):
        kind = next((v for k, v in kinds.items() if (p.get("BEHEERGROEP") or "").startswith(k)), None)
        if kind:
            green.append({"geo_shape": {"geometry": g}, "categorie": kind})
    return {"city_bomen": trees, "city_openbaar-groen0": green}


def the_hague(bbox_ll):
    """Benches, bicycle stands and lamp posts (CC0 1.0 according to data.overheid.nl; its list of play equipment names no licence, so that is left out). The city no longer publishes its trees; those come from the national map, with heights from the laser scan."""
    w, s, e, n = bbox_ll
    base = "https://den-haag-opendata.opendatasoft.com/api/explore/v2.1/catalog/datasets/"
    where = f"in_bbox(geo_point_2d, {s}, {w}, {n}, {e})"
    out = {}
    for name in ("banken", "fietsenrekken", "lichtmasten"):
        out[f"city_things_{name}"] = [r for r in get(f"{base}{name}/exports/json?" + urllib.parse.urlencode({"where": where})) if r.get("geo_point_2d")]
    return out


def amsterdam(bbox_ll):
    """Trees with their height, hedges, planting and litter bins, all CC0 1.0."""
    w, s, e, n = bbox_ll

    def layer(dataset, name):
        out, step = [], 2000
        while True:
            rows = get(f"https://api.data.amsterdam.nl/v1/wfs/{dataset}?" + urllib.parse.urlencode({
                "service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeNames": name, "outputFormat": "geojson", "srsName": "EPSG:4326",
                "count": step, "startIndex": len(out), "bbox": f"{s},{w},{n},{e},urn:ogc:def:crs:EPSG::4326"}))["features"]
            out += rows
            if len(rows) < step:
                return [(f["properties"], f["geometry"]) for f in out if f.get("geometry")]

    trees = []
    for p, g in layer("bomen", "stamgegevens"):
        height = p.get("boomhoogteklasse_actueel") or ""
        if p.get("type_object") != "Stobbe" and "vellen" not in height:  # a stump, or about to be felled
            trees.append({"geo_shape": {"geometry": g}, "hoogte": "" if "Niet" in height else height, "boomsoort": p.get("soortnaam") or ""})
    green, kinds = [], {"Heesters": "Bloeiheesters", "Bosplantsoen": "Bosplantsoen", "Planten": "Vaste planten extensief"}
    for p, g in layer("objectenopenbareruimte", "groenobjecten"):
        if p.get("type_object") == "Haag":
            green.append({"geo_shape": {"geometry": g}, "categorie": "Haag", "streef_hoogte": round((p.get("hoogte") or 1) * 100)})
        elif p.get("type_object") in kinds:
            green.append({"geo_shape": {"geometry": g}, "categorie": kinds[p["type_object"]]})
    bins = [{"geo_point_2d": {"lon": g["coordinates"][0], "lat": g["coordinates"][1]}} for p, g in layer("objectenopenbareruimte", "afvalbakken") if str(p.get("actief")) != "0"]
    return {"city_bomen": trees, "city_openbaar-groen0": green, "city_things_afvalbakken": bins}


ADAPTERS = {"delft": delft, "the-hague": the_hague, "amsterdam": amsterdam}
