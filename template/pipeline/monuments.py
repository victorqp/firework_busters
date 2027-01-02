"""What the national register of listed buildings says about the fronts of old houses: the shape of the gable and what it is made of.
Saves data/raw/<region>/monuments.json: register number -> [x, y, buildings, text]. Open data of the Rijksdienst voor het Cultureel Erfgoed.

Usage: python monuments.py regions/<region>.json
"""
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path

from shapely import STRtree
from shapely.geometry import Point, Polygon
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[2]
POINTS = "https://data.geo.cultureelerfgoed.nl/openbaar/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=openbaar:rijksmonumentpunten&outputFormat=application/json&srsName=EPSG:28992&bbox="
SPARQL = "https://api.linkeddata.cultureelerfgoed.nl/datasets/rce/cho/sparql"
CEO = "prefix ceo: <https://linkeddata.cultureelerfgoed.nl/def/ceo#> "

# The first that fits counts: a stepped gable may be mentioned together with the straight cornice of a house behind it.
GABLES = [("step", r"trapgevel|trapjes"), ("neck", r"halsgevel"), ("bell", r"klokgevel|klokvormig"), ("spout", r"tuitgevel|pakhuisgevel"), ("point", r"puntgevel|topgevel"),
          ("raised", r"verhoogde (lijst|kroonlijst)|verhoogd middendeel|attiek|balustrade|opzetstuk|fronton|kuif"), ("cornice", r"(rechte|houten|geblokte|omgaande)? ?(kroon)?lijst|lijstgevel|rechte? (kroon)?lijst|gootlijst|consoles?")]
WALLS = [("plaster", r"gepleisterd|gepleisterde|bepleister|wit ?geschilderd|stucgevel|cementgevel|gecement"), ("stone", r"zandstenen? (gevel|voorgevel)|natuurstenen? (gevel|voorgevel)|hardstenen? (gevel|voorgevel)|gevel (geheel )?(van|in) (zand|natuur|berg)steen|arduin"),
         ("wood", r"houten (voor)?gevel(?! ?top)"), ("brick", r"bakste|schoon metselwerk|siermetselwerk")]


def read(text):
    """(gable, wall) as far as the text says."""
    t = " ".join(text.lower().split())
    return next((k for k, r in GABLES if re.search(r, t)), None), next((k for k, r in WALLS if re.search(r, t)), None)


def listed(chunks, raw, origin):
    """Building key "a": [gable, wall] for the listed houses; the wall only where it is not of brick."""
    file = raw / "monuments.json"
    for c in chunks.values():
        for b in c["buildings"]:
            b.pop("a", None)
    if not file.exists():
        return
    every, shapes = [b for c in chunks.values() for b in c["buildings"]], []
    for b in every:
        x, y = b["o"][0] / 100, b["o"][1] / 100
        faces = [Polygon([(x + b["v"][i * 3] / 100, y + b["v"][i * 3 + 1] / 100) for i in f[0]]).buffer(.05) for f in b["r"] if len(f[0]) > 2]
        shapes.append(unary_union(faces) if faces else Polygon())
    tree, count = STRtree(shapes), Counter()
    for x, y, _, text in json.loads(file.read_text()).values():
        kind, wall = read(text)
        if not kind and not wall:
            continue
        for i in tree.query(Point(x - origin[0], y - origin[1]), predicate="within"):
            if "a" not in every[i] and every[i]["y"] < 1940 and not every[i].get("t") == 9:
                every[i]["a"] = [kind or "cornice"] + ([wall] if wall in ("plaster", "stone", "wood") else [])
                count[kind or "cornice"] += 1
    print("gables from the register of listed buildings:", dict(count))


def ask(query, tries=4):
    for k in range(tries):
        try:
            r = urllib.request.Request(SPARQL, data=urllib.parse.urlencode({"query": CEO + query}).encode(),
                                       headers={"Accept": "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "map-build"})
            return json.loads(urllib.request.urlopen(r, timeout=90).read())["results"]["bindings"]
        except Exception:
            if k == tries - 1:
                raise
            time.sleep(3 * (k + 1))


def main():
    cfg = json.loads(Path(sys.argv[1]).read_text())
    raw = ROOT / "data" / "raw" / cfg["id"]
    x0, y0, x1, y1 = json.loads((raw / "area.json").read_text())["bbox"]
    out, start = {}, 0
    while True:
        rows = json.loads(urllib.request.urlopen(f"{POINTS}{x0:.0f},{y0:.0f},{x1:.0f},{y1:.0f},EPSG:28992&count=1000&startIndex={start}&sortBy=rijksmonument_nummer", timeout=90).read())["features"]
        for f in rows:
            out[str(f["properties"]["rijksmonument_nummer"])] = [*f["geometry"]["coordinates"][:2], [], ""]
        start += len(rows)
        if len(rows) < 1000:
            break
    numbers = list(out)
    for i in range(0, len(numbers), 120):
        them = " ".join(f'"{n}"' for n in numbers[i:i + 120])
        for r in ask(f"select distinct ?n ?t where {{ values ?n {{ {them} }} ?s ceo:rijksmonumentnummer ?n ; ceo:heeftOmschrijving ?o . ?o ceo:omschrijving ?t }}"):
            if len(r["t"]["value"]) > len(out[r["n"]["value"]][3]):
                out[r["n"]["value"]][3] = r["t"]["value"]
        for r in ask(f"select distinct ?n ?p where {{ values ?n {{ {them} }} ?s ceo:rijksmonumentnummer ?n ; ceo:heeftBasisregistratieRelatie ?b . ?b ceo:heeftBAGRelatie ?g . ?g ceo:pandidentificatie ?p }}"):
            p = r["p"]["value"].rsplit("/", 1)[-1]
            if p not in out[r["n"]["value"]][2]:
                out[r["n"]["value"]][2].append(p)
        print(f"{min(i + 120, len(numbers))} of {len(numbers)}", flush=True)
    (raw / "monuments.json").write_text(json.dumps(out, ensure_ascii=False))
    kinds = [read(v[3]) for v in out.values()]
    print(len(out), "listed buildings;", sum(bool(v[2]) for v in out.values()), "with their building; gables", dict(Counter(k for k, _ in kinds)), "walls", dict(Counter(k for _, k in kinds)))


if __name__ == "__main__":
    main()
