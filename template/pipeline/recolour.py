"""Give a finished map its colours again, after a change in paint.py or in regions/<id>.looks.json. Takes seconds instead of minutes.

Usage: python recolour.py regions/<region>.json
"""
import gzip
import json
import sys
from pathlib import Path

from build import Builder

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
    file.write_bytes(gzip.compress(json.dumps(world, separators=(",", ":")).encode(), 9, mtime=0))
    print(f"{file.name}: {file.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
