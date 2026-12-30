"""Adds words, sound and the closing card to the pictures and writes the film.

Usage: python tools/trailer/compose.py <frames dir> <landscape|portrait> <out.mp4> [second]   (a second writes one picture)
Needs: pip install numpy pillow fonttools brotli resvg-py imageio-ffmpeg
"""
import io
import json
import math
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import imageio_ffmpeg
import numpy as np
import resvg_py
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
T = json.loads((Path(__file__).parent / "timeline.json").read_text())
FRAMES, SHAPE, OUT = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
FPS, (W, H), TALL = T["fps"], T["sizes"][SHAPE], SHAPE == "portrait"
END, STOP = T["shots"]["end"]
URL = "firework-busters.nlnewdev.workers.dev"

font_file = Path(tempfile.gettempdir()) / "fredoka-700.ttf"
_f = instantiateVariableFont(TTFont(ROOT / "node_modules/@fontsource-variable/fredoka/files/fredoka-latin-wght-normal.woff2"), {"wght": 700})
_f.flavor = None
_f.save(font_file)
fonts = {}


def font(size):
    return fonts.setdefault(size, ImageFont.truetype(str(font_file), size))


def ease(t):
    t = min(1, max(0, t))
    return t * t * (3 - 2 * t)


def pop(t):
    """Comes in a little too large, like the title of the game."""
    return 1 if t >= .3 else 1 + 1.1 * (1 - ease(t / .3))


def fit(text, size, width):
    while size > 12 and font(size).getlength(text) > width:
        size -= 2
    return size


def words(img, text, size, x, y, alpha=1, fill=(255, 255, 255), edge=(12, 18, 48), scale=1.0):
    """Text with a dark edge; long lines are broken in two on an upright screen."""
    lines = [text]
    if TALL and font(size).getlength(text) > W * .86 and " " in text:
        parts = text.split(" ")
        k = min(range(1, len(parts)), key=lambda i: abs(len(" ".join(parts[:i])) - len(text) / 2))
        lines = [" ".join(parts[:k]), " ".join(parts[k:])]
    size = min(fit(line, size, W * .9) for line in lines)
    size = max(12, int(size * scale))
    layer = Image.new("RGBA", img.size)
    d = ImageDraw.Draw(layer)
    for i, line in enumerate(lines):
        yy = y + (i - (len(lines) - 1) / 2) * size * 1.12
        d.text((x, yy + size * .07), line, font=font(size), anchor="mm", fill=(*edge, 255), stroke_width=max(3, size // 9), stroke_fill=(*edge, 255))
        d.text((x, yy), line, font=font(size), anchor="mm", fill=(*fill, 255), stroke_width=max(3, size // 9), stroke_fill=(*edge, 255))
        d.text((x, yy), line, font=font(size), anchor="mm", fill=(*fill, 255))
    if alpha < 1:
        layer.putalpha(layer.getchannel("A").point(lambda v: int(v * alpha)))
    img.alpha_composite(layer)


banner = Image.open(io.BytesIO(bytes(resvg_py.svg_to_bytes(svg_path=str(ROOT / "docs/banner.svg"), width=1500)))).convert("RGBA")


def closing(t):
    """Title, address and a sky that keeps sparkling."""
    img = Image.new("RGBA", (W, H))
    d = ImageDraw.Draw(img)
    for y in range(H):
        k = y / H
        d.line([(0, y), (W, y)], fill=(int(7 + 50 * k), int(11 + 34 * k), int(29 + 68 * k), 255))
    for i in range(70):
        a = 120 + int(100 * math.sin(t * 3 + i))
        d.ellipse([(i * 397) % W, (i * 211) % H, (i * 397) % W + 2, (i * 211) % H + 2], fill=(255, 255, 255, a))
    spots = [(.16, .13, "#ffc24a", 0), (.82, .1, "#ff6a5a", .7), (.5, .2, "#8fd0ff", 1.3), (.2, .87, "#ff8be0", .4), (.84, .85, "#8dff9a", 1)] if TALL else [(.08, .3, "#ffc24a", 0), (.93, .25, "#ff6a5a", .7), (.93, .72, "#8fd0ff", 1.3), (.07, .75, "#ff8be0", .4)]
    for x, y, c, wait in spots:
        k = ((t - wait) % 2) / 1.3
        if t > wait and k < 1:
            for i in range(18):
                a, r = i / 18 * 2 * math.pi, 120 * ease(k)
                d.line([(x * W + math.cos(a) * r * .45, y * H + math.sin(a) * r * .45), (x * W + math.cos(a) * r, y * H + math.sin(a) * r)], fill=c, width=max(1, int(5 * (1 - k))))
    s = (W * (1.0 if TALL else .72) / banner.width) * pop(t) * (1 + t * .008)
    b = banner.resize((int(banner.width * s), int(banner.height * s)), Image.LANCZOS)
    cy = H * (.4 if TALL else .36)
    img.alpha_composite(b, (0, 0), (0, 0)) if False else img.paste(b, (int(W / 2 - b.width / 2), int(cy - b.height / 2)), b)
    if t > .35:
        k = ease((t - .35) / .3)
        size = fit(URL, 44, W * .84)
        w, y = font(size).getlength(URL) + size * 1.4, H * (.63 if TALL else .8)
        layer = Image.new("RGBA", img.size)
        e = ImageDraw.Draw(layer)
        e.rounded_rectangle([W / 2 - w / 2, y - size, W / 2 + w / 2, y + size], size, fill=(255, 197, 61, 255))
        e.text((W / 2, y), URL, font=font(size), anchor="mm", fill=(58, 32, 0, 255))
        layer.putalpha(layer.getchannel("A").point(lambda v: int(v * k)))
        img.alpha_composite(layer)
        words(img, "Play free in your browser", 46 if TALL else 38, W / 2, H * (.7 if TALL else .91), k)
    return img


def picture(i):
    t = i / FPS
    if t >= END:
        img = closing(t - END)
    else:
        img = Image.open(FRAMES / f"f{i:04d}.ppm").convert("RGBA")
        tag = FRAMES / f"f{i:04d}.json"
        near = (t - T["shots"]["catch"][0]) / (T["caught"] - T["shots"]["catch"][0])
        if tag.exists() and .25 < near:
            x, y = json.loads(tag.read_text())
            size, name = 26, "Daan"
            w, y = font(size).getlength(name) + 28, max(40, y)
            d = ImageDraw.Draw(img)
            d.rounded_rectangle([x - w / 2, y - 38, x + w / 2, y - 2], 11, fill=(196, 45, 45, 255))
            d.text((x, y - 20), name, font=font(size), anchor="mm", fill="white")
        k = t - T["caught"]
        if 0 < k and t < T["shots"]["catch"][1]:
            z = pop(k)
            w, h, y = 460 * z, 196 * z, H * .5
            layer = Image.new("RGBA", img.size)
            d = ImageDraw.Draw(layer)
            d.rounded_rectangle([W / 2 - w / 2, y - h / 2, W / 2 + w / 2, y + h / 2], 30, fill=(19, 28, 58, 240), outline=(255, 197, 61, 255), width=4)
            cx, cy, g = W / 2, y - 48 * z, (255, 197, 61, 255)
            d.pieslice([cx - 24 * z, cy - 46 * z, cx + 24 * z, cy + 22 * z], 0, 180, fill=g)
            d.rectangle([cx - 24 * z, cy - 28 * z, cx + 24 * z, cy - 11 * z], fill=g)
            for s in (-1, 1):
                d.arc([cx + s * 26 * z - 13 * z, cy - 26 * z, cx + s * 26 * z + 13 * z, cy + 2 * z], 0, 360, fill=g, width=5)
            d.rectangle([cx - 4 * z, cy + 18 * z, cx + 4 * z, cy + 30 * z], fill=g)
            d.rectangle([cx - 18 * z, cy + 28 * z, cx + 18 * z, cy + 36 * z], fill=g)
            d.text((cx, y + 22 * z), "Thank you for protecting Meerhoven!", font=font(max(8, int(23 * z))), anchor="mm", fill="white")
            d.text((cx, y + 64 * z), "+€40", font=font(max(8, int(40 * z))), anchor="mm", fill=g)
            img.alpha_composite(layer)
    for a, b, text, kind in T["captions"]:
        if a <= t < b:
            size = {"small": 50, "big": 66, "huge": 118}[kind]
            low = T["shots"]["boom"][0] < t < T["shots"]["boom"][1]  # the sky is busy then
            words(img, text, size, W / 2, H * ((.8 if low else .2 if kind != "small" else .16) if TALL else (.84 if kind != "small" else .86)), min(1, (b - t) / .2), (255, 210, 79) if kind == "huge" else (255, 255, 255), scale=pop(t - a) if kind != "small" else 1)
    return img


def film():
    last = None
    for i in range(round(STOP * FPS)):
        img = picture(i).convert("RGB")
        t = i / FPS
        start = next((s[0] for s in T["shots"].values() if 0 < s[0] <= t < s[0] + .25), None)
        if start is None:
            last = img
        elif last is not None:  # melt from the last picture of the shot before
            img = Image.blend(last, img, ease((t - start) / .25))
        fade = min(1, t / .5, (STOP - t) / .4)
        yield img if fade >= 1 else Image.blend(Image.new("RGB", img.size), img, max(0, fade))


RATE = 44100


def sound():
    n, rng = int(STOP * RATE), np.random.default_rng(3)
    mix = np.zeros(n + RATE * 3)

    def put(at, s, gain=1.0):
        i = int(at * RATE)
        mix[i:i + len(s)] += s[:len(mix) - i] * gain

    def env(length, hit=.005, fall=4.0):
        x = np.arange(int(length * RATE)) / RATE
        return x, np.minimum(1, x / hit) * np.exp(-x * fall)

    def tone(f, length, fall=4.0, shape="bell"):
        x, e = env(length, fall=fall)
        if shape == "bell":
            return e * (np.sin(2 * np.pi * f * x) + .4 * np.sin(2 * np.pi * f * 2.76 * x) * np.exp(-x * 5) + .2 * np.sin(2 * np.pi * f * 5.4 * x) * np.exp(-x * 9))
        if shape == "bass":
            return e * np.tanh(1.8 * (np.sin(2 * np.pi * f * x) + .5 * np.sin(4 * np.pi * f * x)))
        return e * (np.sin(2 * np.pi * f * x) + .35 * np.sin(4 * np.pi * f * x) + .2 * np.sin(6 * np.pi * f * x))

    def noise(length, fall, low=0, hit=.003):
        x, e = env(length, hit, fall)
        s = rng.standard_normal(len(x))
        if low:
            k = np.exp(-np.arange(int(RATE / low)) * low * 4 / RATE)
            s = np.convolve(s, k / np.sqrt((k ** 2).sum()), "same")
        return s * e

    def kick():
        x, e = env(.28, .002, 14)
        return e * np.sin(2 * np.pi * (48 * x + 9 * (1 - np.exp(-x * 30))))

    note = lambda k: 440 * 2 ** ((k - 69) / 12)
    beat, S = .5, T["shots"]
    # Rushing air for the dive
    dive = S["dive"][1] + .3
    x = np.arange(int(dive * RATE)) / RATE
    air = np.convolve(rng.standard_normal(len(x)), np.ones(60) / 8, "same")
    put(0, air * np.sin(np.pi * np.minimum(1, x / dive)) ** 2 * (.3 + x / 2.5), .17)
    # Chords per bar of two seconds: minor while sneaking, major once it is a party
    bars = [(S["street"][0], 4, [50, 57, 62, 65]), (S["chase"][0], 4, [46, 53, 58, 62]), (S["catch"][0], 2, [50, 57, 62, 65]), (S["catch"][0] + 1, 2, [53, 60, 65, 69]), (S["ring"][0], 3, [48, 55, 60, 64])]
    for at, beats, ch in bars:
        busy = at >= S["chase"][0]
        for k in range(beats * 2):
            put(at + k * .25, tone(note(ch[[0, 2, 1, 3, 2, 3, 1, 2][k]] + 12), .5, 9, "pluck"), .13)
        for k in range(beats):
            put(at + k * beat, tone(note(ch[0] - 12 + (7 if k == 3 else 0)), .42, 5, "bass"), .24)
            if busy:
                put(at + k * beat, kick(), .75)
                put(at + k * beat + .25, noise(.06, 60), .1)
                if k % 2:
                    put(at + k * beat, noise(.18, 22), .17)
    # Bells over the opening and before the bang
    for k, p in enumerate([74, 77, 81, 86]):
        put(.2 + k * .4, tone(note(p), 1.8, 2.4), .11)
    for t0, side, ahead, high, size, *_ in T["bursts"]:
        x, e = env(.9, .1, .6)
        put(t0 - .9, e * np.sin(2 * np.pi * (700 * x + 850 * x * x)), .03)
        x, e = env(1.4, .002, 4)
        put(t0, e * np.sin(2 * np.pi * (34 * x + 6 * (1 - np.exp(-x * 14)))), .95 * size)
        put(t0, noise(1.1, 5, 900), .22 * size)
        for _ in range(26):
            put(t0 + .5 + rng.random() * 1.2, noise(.03, 120), .05 + rng.random() * .07)
    for k, p in enumerate([74, 78, 81, 86, 81, 86, 90]):
        put(T["bursts"][-1][0] + .1 + k * .13, tone(note(p), 1.8, 2.6), .13)
    for k, p in enumerate([72, 72, 72, 79]):
        put(T["caught"] + k * .12, tone(note(p), .9 if k == 3 else .2, 3 if k == 3 else 10, "pluck"), .22)
    # Closing chord with bells running up
    for p in (38, 50, 57, 62, 66, 69):
        put(END, tone(note(p), 3.8, 1.1, "pluck"), .12)
    put(END, kick(), .9)
    put(END, noise(1.6, 3), .07)
    for k, p in enumerate([74, 78, 81, 86, 90, 93]):
        put(END + .1 + k * .12, tone(note(p), 2.6, 1.7), .11)
    # A little room around everything
    wet = np.zeros_like(mix)
    for d, g in ((.031, .3), (.047, .25), (.083, .2), (.127, .15), (.211, .1)):
        k = int(d * RATE)
        wet[k:] += mix[:-k] * g
    out = np.tanh((mix + wet * .6)[:n] * 1.05)
    out[-int(.5 * RATE):] *= np.linspace(1, 0, int(.5 * RATE))
    return (out / np.abs(out).max() * .9 * 32767).astype("<i2")


def main():
    if len(sys.argv) > 4:
        for k, sec in enumerate(sys.argv[4].split(",")):
            picture(round(float(sec) * FPS)).convert("RGB").save(OUT.replace("%", str(k)))
        return
    wav = Path(tempfile.gettempdir()) / f"trailer-{SHAPE}.wav"
    with wave.open(str(wav), "wb") as f:
        f.setnchannels(1); f.setsampwidth(2); f.setframerate(RATE)
        f.writeframes(sound().tobytes())
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-i", str(wav),
           "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", OUT]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for img in film():
        p.stdin.write(img.tobytes())
    p.stdin.close()
    if p.wait():
        raise SystemExit("ffmpeg failed")
    print(OUT, f"{Path(OUT).stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
