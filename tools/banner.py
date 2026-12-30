"""Draws docs/banner.svg, the moving picture on top of the README, from the game's own loading scene.

Usage: python tools/banner.py   (needs: pip install fonttools brotli)
"""
import re
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]
page = (ROOT / "template/game/client/index.html").read_text()
scene = page[page.index('<div id="scene"'):page.index('<div id="logo">')]
font = instantiateVariableFont(TTFont(ROOT / "node_modules/@fontsource-variable/fredoka/files/fredoka-latin-wght-normal.woff2"), {"wght": 700})


def write(text, size, middle, y):
    """Text as outlines, because fonts are not loaded inside pictures on GitHub."""
    glyphs, names, scale = font.getGlyphSet(), font.getBestCmap(), size / font["head"].unitsPerEm
    x, out = middle - sum(glyphs[names[ord(c)]].width for c in text) * scale / 2, []
    for c in text:
        glyph, pen = glyphs[names[ord(c)]], SVGPathPen(glyphs, ntos=lambda v: f"{v:.1f}")
        glyph.draw(TransformPen(pen, (scale, 0, 0, -scale, x, y)))
        out.append(pen.getCommands())
        x += glyph.width * scale
    return "".join(out)


town = re.search(r'<svg class="town"[^>]*>(.*?)</svg>', scene, re.S)[1]
runners = re.findall(r'<svg viewBox="0 0 60 60" class="(\w+)">(.*?)</svg>', scene, re.S)
bursts = re.findall(r'<path pathLength="1" d="([^"]+)"/>', scene)
first, second, small = write("FIREWORK", 118, 600, 176), write("BUSTERS", 118, 600, 280), write("a chase game in real Dutch streets", 30, 600, 334)
places = [(170, 150, "#ffd24f", 0), (1035, 128, "#ff6a5a", 0.9), (905, 300, "#8fd0ff", 1.7)]
stars = "".join(f'<circle cx="{(i * 397) % 1200}" cy="{(i * 151) % 330}" r="{1 + i % 3 * 0.5}"/>' for i in range(46))
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 560" role="img" aria-label="Firework Busters: a patrol officer chases somebody with a rocket past Dutch houses at night">
<style>
.burst path{{fill:none;stroke-width:4;stroke-linecap:round;animation:open 2.6s ease-out infinite}}
@keyframes open{{0%{{transform:scale(.05);opacity:0}}8%{{opacity:1}}55%{{transform:scale(1);opacity:.85}}80%,100%{{transform:scale(1.08) translateY(9px);opacity:0}}}}
.w0{{animation:glow 3.1s infinite}}.w1{{animation:glow 4.3s -1s infinite}}.w2{{animation:glow 5.2s -2.4s infinite}}
@keyframes glow{{50%{{opacity:.45}}}}
.chase{{animation:run 7s linear infinite}}
@keyframes run{{from{{transform:translateX(-830px)}}to{{transform:translateX(690px)}}}}
.leg{{transform-box:fill-box;transform-origin:50% 0;animation:stride .42s ease-in-out infinite alternate}}.l2{{animation-delay:-.42s}}
@keyframes stride{{from{{transform:rotate(38deg)}}to{{transform:rotate(-38deg)}}}}
.spark{{transform-box:fill-box;transform-origin:center;animation:spark .3s steps(2) infinite}}
@keyframes spark{{50%{{transform:scale(1.5) rotate(40deg)}}}}
@media (prefers-reduced-motion:reduce){{*{{animation:none!important}}}}
</style>
<defs><linearGradient id="n" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#070b1d"/><stop offset=".6" stop-color="#141d47"/><stop offset="1" stop-color="#3a2f63"/></linearGradient></defs>
<clipPath id="c"><rect width="1200" height="560" rx="28"/></clipPath>
<g clip-path="url(#c)"><path fill="url(#n)" d="M0 0h1200v560H0z"/><g fill="#fff" opacity=".7">{stars}</g>
{"".join(f'<g class="burst" transform="translate({x} {y})"><path stroke="{c}" style="animation-delay:{d}s" d="{b}"/></g>' for b, (x, y, c, d) in zip(bursts, places))}
<g transform="translate(0 300)">{town.strip()}</g>
<g transform="rotate(-3 600 200)" stroke-linejoin="round"><path d="{first}{second}" fill="#101a3e" stroke="#101a3e" stroke-width="22"/><path d="{first}" fill="#a34a08" transform="translate(0 7)"/><path d="{second}" fill="#2448a8" transform="translate(0 7)"/><path d="{first}" fill="#ffd24f"/><path d="{second}" fill="#fff"/></g>
<path d="{small}" fill="#dfe6ff" stroke="#101a3e" stroke-width="7" paint-order="stroke"/>
<g class="chase">{"".join(f'<g transform="translate({x} 466) scale(1.12)">{body}</g>' for (_, body), x in zip(runners, (650, 530)))}</g>
</g></svg>
'''
(ROOT / "docs/banner.svg").write_text(svg)
print(f"docs/banner.svg: {len(svg) / 1000:.0f} kB")
