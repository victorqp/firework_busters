"""Make a playable region in one go.

Usage: python template/pipeline/make.py regions/<region>.json

Downloads the open data, builds the world file, samples roof colours and checks the result. When a
Mapillary token is available, wall colours are taken from street photos as well.
Every step keeps what it already has, so it can be stopped and started again.
"""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def step(name, region):
    print(f"\n== {name}", flush=True)
    if subprocess.run([sys.executable, "-u", str(HERE / f"{name}.py"), region]).returncode:
        raise SystemExit(f"{name} failed; fix the problem and run the same command again")


def main():
    if len(sys.argv) < 2 or not Path(sys.argv[1]).exists():
        raise SystemExit(__doc__)
    region = sys.argv[1]
    json.loads(Path(region).read_text())
    env = ROOT / ".env"
    photos = bool(os.environ.get("MAPILLARY_TOKEN")) or (env.exists() and any(
        line.startswith("MAPILLARY_TOKEN=") and line.split("=", 1)[1].strip() for line in env.read_text().splitlines()))
    step("fetch", region)
    step("heights", region)
    step("surfaces", region)
    step("monuments", region)  # gables and cornices of listed houses
    step("build", region)  # the next steps need the shapes
    if photos:
        for name in ("mapillary", "facades", "looks"):
            step(name, region)
    else:
        print("\nNo MAPILLARY_TOKEN: wall colours are guessed from the age of the buildings.")
    step("roofs", region)
    step("build", region)
    # What grows in front of every house; needs the finished map, and recolour puts it in.
    step("yards", region)
    step("recolour", region)
    if photos:
        subprocess.run([sys.executable, str(HERE / "coverage.py"), region])  # which streets have photos that were not used
    # A list of free photos to compare with. It is not needed for the map and takes long in a city, so it can be skipped.
    if "--photos" in sys.argv:
        step("commons", region)
    # Every kind of mistake that was ever found in a map is looked for, against the sources; the check below plays the game on it as well.
    step("audit", region)
    print("\n== check", flush=True)
    npm = shutil.which("npm")
    if not npm:
        print("Node.js was not found. Run `npm run check -- %s` before you put this online." % json.loads(Path(region).read_text())["id"])
    elif subprocess.run([npm, "run", "--silent", "check", "--", json.loads(Path(region).read_text())["id"]], cwd=ROOT).returncode:
        raise SystemExit("The map was made, but the check above found something to fix before it goes online.")
    print("\nDone. Run `npm run build` to put the region into the game.")


if __name__ == "__main__":
    main()
