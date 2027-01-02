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
from measured import measure
from pitches import pitches
from relief import Heights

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
    maker.fit_trees()
    maker.yards_seen()
    file.write_bytes(gzip.compress(json.dumps(world, separators=(",", ":")).encode(), 9, mtime=0))
    print(f"{file.name}: {file.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
