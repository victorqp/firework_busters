"""Make the photo materials of the game from ambientCG (CC0 1.0). Only needed to change them; the results are in the repository.

Usage: python materials.py <folder with the downloaded *_1K-JPG.zip files; what is missing is downloaded>
Walls and roofs keep the colour of each building, so their picture holds height, shade and mortar in red, green and blue.
Ground keeps the colours of the photo, with its height as a second picture.
"""
import io
import sys
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[1] / "game" / "client" / "photos"
WALLS = {"brick": "Bricks101", "tiles": "RoofingTiles014A"}
GROUND = {"clinker": "PavingStones114", "slabs": "Tiles038", "parking": "PavingStones109", "asphalt": "Asphalt031", "grass": "Grass004", "moss": "Ground037", "bark": "Bark014",
          "gravel": "Gravel037", "setts": "PavingStones046"}


def parts(folder, name):
    file = folder / f"{name}.zip"
    if not file.exists():
        req = urllib.request.Request(f"https://ambientcg.com/get?file={name}_1K-JPG.zip", headers={"User-Agent": "region-pipeline/1.0"})
        file.write_bytes(urllib.request.urlopen(req, timeout=120).read())
    z = zipfile.ZipFile(file)
    def read(kind, mode):
        return np.asarray(Image.open(io.BytesIO(z.read(next(n for n in z.namelist() if kind in n and n.endswith(".jpg"))))).convert(mode), float)
    return read("_Color", "RGB"), read("_Displacement", "L"), read("_AmbientOcclusion", "L")


def spread(a):
    lo, hi = np.percentile(a, (1, 99))
    return np.clip((a - lo) / max(hi - lo, 1), 0, 1)


def main():
    folder = Path(sys.argv[1])
    OUT.mkdir(exist_ok=True)
    for out, name in WALLS.items():
        colour, height, shade = parts(folder, name)
        light = colour @ (.3, .59, .11)
        grey = colour.max(-1) - colour.min(-1)
        mortar = np.clip((60 - grey) / 28, 0, 1) * np.clip((light - 95) / 30, 0, 1) if out == "brick" else np.zeros_like(light)
        brick = np.median(light[mortar < .1])
        # The shade of a brick around 0.5, so that twice its value times the colour of the house is right on average.
        tone = np.clip(light / brick * .5, 0, 1) * (.55 + .45 * shade / 255)
        tone = np.where(mortar > .1, tone * (1 - mortar) + mortar * np.clip(light / 330, 0, 1), tone)
        Image.fromarray((np.stack([spread(height), tone, mortar], -1) * 255).astype(np.uint8)).save(OUT / f"{out}.webp", quality=84, method=6)
    for out, name in GROUND.items():
        colour, height, shade = parts(folder, name)
        colour = colour * (.6 + .4 * shade[..., None] / 255)
        if out == "bark":
            colour = np.asarray(Image.fromarray(colour.astype(np.uint8)).resize((512, 512)), float)
            height = np.asarray(Image.fromarray(height.astype(np.uint8)).resize((512, 512)), float)
        if out in ("grass", "moss", "asphalt", "gravel"):  # large patches would show where the picture repeats
            im = Image.fromarray(colour.astype(np.uint8))
            tiled = Image.new("RGB", (im.width * 3, im.height * 3))
            for x in range(3):
                for y in range(3):
                    tiled.paste(im, (x * im.width, y * im.height))
            small = tiled.resize((48, 48), Image.Resampling.BOX).resize(tiled.size, Image.Resampling.BICUBIC)
            blur = np.asarray(small.crop((im.width, im.height, im.width * 2, im.height * 2)), float)
            colour = np.clip(colour - .7 * (blur - blur.mean((0, 1))), 0, 255)
        Image.fromarray(colour.astype(np.uint8)).save(OUT / f"{out}.webp", quality=78, method=6)
        h = Image.fromarray((spread(height) * 255).astype(np.uint8))
        h.resize((h.width // 2, h.height // 2)).save(OUT / f"{out}-height.webp", quality=70, method=6)
        print(out, name, "mean", [int(v) for v in colour.mean((0, 1))])
    print(f"{sum(f.stat().st_size for f in OUT.glob('*.webp')) / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
