"""Give a finished map its colours again, after a change in paint.py or in regions/<id>.looks.json. Takes seconds instead of minutes.

Usage: python recolour.py regions/<region>.json
"""
import gzip
import json
import sys
from pathlib import Path

from pyproj import Transformer
from shapely.geometry import shape
from shapely.prepared import prep

from agree import agree
from build import Builder
from carports import carports, seen
from gardens import clear_fronts
from lean import lean, no_walking
from measured import measure
from monuments import listed
from pitches import pitches
from nets import nets
from relief import Heights
from stations import stations

ROOT = Path(__file__).resolve().parents[2]


def main():
    cfg = json.loads(Path(sys.argv[1]).read_text())
    file = ROOT / "data" / "regions" / cfg["id"] / "world.json.gz"
    world = json.loads(gzip.decompress(file.read_bytes()))
    maker = Builder.__new__(Builder)  # only its colours; the map itself stays as it is
    maker.cfg, maker.raw, maker.chunks = cfg, ROOT / "data" / "raw" / cfg["id"], world["chunks"]
    world["palette"] = maker.colours()
    world["styles"] = list(maker.styles.values())
    world["layouts"] = list(maker.layouts.values())
    # Landmarks that were added or changed since; those already there keep what was measured for them.
    spot = lambda p: [round(p[0] - world["origin"][0], 1), round(p[1] - world["origin"][1], 1)]
    for l in cfg.get("landmarks", []):
        if l["kind"] in ("vaults", "stand", "loose"):
            world["landmarks"] = [o for o in world["landmarks"] if o["name"] != l["name"]] + [{**l, "at": spot(l["at"]), "footprint": [], **({"front": [*spot(l["front"][:2]), *spot(l["front"][2:])]} if "front" in l else {}),
                                                                                                **({"faces": [{**f, "at": [*spot(f["at"][:2]), *spot(f["at"][2:])]} for f in l["faces"]]} if "faces" in l else {})}]
    places = [json.loads(p.read_text())["elements"] for n in ("osm", "osm_places") if (p := maker.raw / f"{n}.json").exists()]
    to_rd, (ox, oy) = Transformer.from_crs(4326, 28992, always_xy=True).transform, world["origin"]
    agree(world["chunks"], world["origin"], sum(places, []), to_rd)
    size = world["chunkSize"]
    key = lambda x, y: f"{int((x - ox) // size)},{int((y - oy) // size)}"
    inside = prep(shape(maker.load("area")["area"]))
    pitches(world["chunks"], world["origin"], sum(places, []), to_rd, maker.raw, key, inside.contains)
    heights = Heights(maker.raw)
    measure(world["chunks"], maker.raw, heights, world["origin"])
    carports(world["chunks"], world["origin"], maker.raw, heights, key, seen(cfg))
    clear_fronts(world["chunks"])
    listed(world["chunks"], maker.raw, world["origin"])
    nets(world["chunks"], maker.raw, heights, world["origin"], key, cfg.get("nets", []))
    stations(world["chunks"], world["origin"], sum(places, []), to_rd, heights)
    maker.fit_trees()
    maker.yards_seen()
    print(f"corners left out: {lean(world['chunks'])}; roads without walkers: {no_walking(world['ways'], maker.load('osm')['elements'], to_rd, world['origin'])}")
    file.write_bytes(gzip.compress(json.dumps(world, separators=(",", ":")).encode(), 9, mtime=0))
    print(f"{file.name}: {file.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
