"""Draws docs/banner.svg, the moving picture on top of the README: fireworks over a canal in Amsterdam.

Usage: python tools/banner.py [file]   (needs: pip install fonttools brotli)
"""
import math
import random
import sys
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = next(p for p in Path(__file__).resolve().parents if (p / "package.json").exists())
W, H, QUAY = 1200, 640, 528
font = instantiateVariableFont(TTFont(ROOT / "node_modules/@fontsource-variable/fredoka/files/fredoka-latin-wght-normal.woff2"), {"wght": 700})
rnd = random.Random(21)


def n(v):
    return f"{v:.1f}".rstrip("0").rstrip(".")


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


# Fireworks: place, size, two colours, when, and what kind.
ROUND = 6  # seconds after which everything starts again
SHOW = [(168, 168, 118, "#ffd24f", "#ff8a2e", 0, "ball"), (1030, 150, 132, "#ff5f6d", "#ffd24f", .8, "ball"), (985, 366, 74, "#8fd0ff", "#fff", 1.7, "dots"),
        (300, 372, 78, "#c79bff", "#fff", 2.4, "ball"), (72, 330, 66, "#7be3a0", "#eaffc0", 3.3, "dots"), (1130, 318, 84, "#ffb347", "#fff3c4", 4, "willow"), (760, 62, 62, "#ff8ac4", "#fff", 4.9, "dots")]


def firework(x, y, r, a, b, when, kind):
    """A rocket that climbs, opens, sparkles a second time and falls. The water below lights up with it."""
    rays, tips, count = [], [], {"ball": 20, "dots": 22, "willow": 16}[kind]
    for i in range(count):
        t = i * 2 * math.pi / count + .1
        c, s, k = math.cos(t), math.sin(t), 1 if i % 2 else .84
        if kind == "dots":
            rays += [f"M{n(c*r*q*k)} {n(s*r*q*k)}h.1" for q in (.34, .56, .78, .98)]
        elif kind == "willow":
            rays.append(f"M{n(c*r*.16)} {n(s*r*.12)}Q{n(c*r*.72)} {n(s*r*.55-r*.2)} {n(c*r*k)} {n(s*r*.66+r*.36)}")
            tips.append(f"M{n(c*r*k)} {n(s*r*.66+r*.44)}h.1")
        else:
            rays.append(f"M{n(c*r*.2)} {n(s*r*.2)}L{n(c*r*k)} {n(s*r*k)}")
            tips.append(f"M{n(c*r*k*1.13)} {n(s*r*k*1.13)}h.1")
    core = "".join(f"M{n(math.cos(t)*r*.1)} {n(math.sin(t)*r*.1)}L{n(math.cos(t)*r*.42)} {n(math.sin(t)*r*.42)}" for t in [i * math.pi / 5 for i in range(10)]) if kind == "ball" else ""
    d = f'style="animation-delay:{n(when)}s"'
    return (f'<g transform="translate({x} {y})" class="fw"><path class="up" {d} d="M0 0V60" stroke="{b}" stroke-width="3"/><circle class="halo" {d} r="{n(r*1.35)}" fill="url(#h{SHOW.index((x, y, r, a, b, when, kind))})"/>'
            f'<path class="open" {d} stroke="{a}" stroke-width="{n(r*.05 if kind != "dots" else r*.075)}" d="{"".join(rays)}"/>'
            + (f'<path class="open" {d} stroke="{b}" stroke-width="{n(r*.05)}" d="{core}"/>' if core else "")
            + (f'<path class="tips" {d} stroke="#fff" stroke-width="{n(r*.055)}" d="{"".join(tips)}"/>' if tips else "") + "</g>",
            f'<ellipse class="wet" {d} cx="{x}" cy="{QUAY+52}" rx="{n(r*1.25)}" ry="34" fill="url(#h{SHOW.index((x, y, r, a, b, when, kind))})"/>')


WALLS = ["#4b2440", "#262b63", "#5c3038", "#1f3f55", "#3c2560", "#54303a", "#233a6b", "#63393a", "#2f2050", "#1f4450"]
TRIM = "#b9a9a6"


def house(x, w, h, kind, wall):
    """A canal house with its gable, sash windows that get lower on every floor, and a door."""
    t, m, g, out = QUAY - h, x + w / 2, w * .5, []
    gable = {
        "step": "".join(f"V{n(t-(i+1)*g*.24)}H{n(x+(i+1)*w*.11)}" for i in range(4)) + f"V{n(t-g*1.18)}H{n(m+w*.06)}V{n(t-g*.96)}" + "".join(f"H{n(x+w-(3-i)*w*.11)}V{n(t-(3-i)*g*.24)}" for i in range(4)),
        "neck": f"Q{n(x+w*.2)} {n(t-g*.1)} {n(x+w*.24)} {n(t-g*.72)}H{n(x+w*.2)}V{n(t-g*.82)}Q{n(m)} {n(t-g*1.35)} {n(x+w*.8)} {n(t-g*.82)}V{n(t-g*.72)}H{n(x+w*.76)}Q{n(x+w*.8)} {n(t-g*.1)} {n(x+w)} {n(t)}",
        "bell": f"C{n(x+w*.22)} {n(t-g*.05)} {n(x+w*.14)} {n(t-g*.8)} {n(x+w*.34)} {n(t-g*.9)}Q{n(m)} {n(t-g*1.3)} {n(x+w*.66)} {n(t-g*.9)}C{n(x+w*.86)} {n(t-g*.8)} {n(x+w*.78)} {n(t-g*.05)} {n(x+w)} {n(t)}",
        "spout": f"L{n(m-w*.09)} {n(t-g*.92)}V{n(t-g*1.1)}H{n(m+w*.09)}V{n(t-g*.92)}L{n(x+w)} {n(t)}",
        "flat": f"V{n(t-9)}H{n(x+w)}V{n(t)}"}[kind]
    out.append(f'<path fill="{wall}" d="M{n(x)} {QUAY}V{n(t)}{gable}V{QUAY}z"/><path fill="none" stroke="{TRIM}" stroke-width="2.6" stroke-linejoin="round" d="M{n(x)} {n(t)}{gable}"/>')
    if kind != "flat":
        out.append(pane(m - w * .07, t - g * .5, w * .14, g * .38))
    rows, pad = 2 if h < 104 else 3, w * .1
    cw, step = (w - 2 * pad) / 3, (h - 8) / rows
    side = rnd.choice((0, 2))
    for r in range(rows):
        for c in range(3):
            wx, ww = x + pad + c * cw + cw * .17, cw * .66
            if r == rows - 1 and c == side:
                out.append(f'<path fill="{TRIM}" d="M{n(wx-1.5)} {QUAY}v{n(-step*.84)}h{n(ww+3)}v{n(step*.84)}z"/><path fill="{rnd.choice(["#1a5a42", "#7c262c", "#1f3272"])}" d="M{n(wx)} {QUAY}v{n(-step*.62)}h{n(ww)}v{n(step*.62)}z"/><path fill="#ffc96b" d="M{n(wx)} {n(QUAY-step*.68)}v{n(-step*.11)}h{n(ww)}v{n(step*.11)}z"/>')
            else:
                out.append(pane(wx, t + 7 + r * step, ww, step * (.62 + .05 * r)))
    return "".join(out)


def pane(x, y, w, h):
    """A sash window; some of the lights go on and off."""
    lit, cls = rnd.random() < .6, rnd.choice(["", "", ' class="w0"', ' class="w1"', ' class="w2"'])
    light = f'<path{cls if lit else ""} fill="{rnd.choice(["#ffc96b", "#ffd98a", "#ffb95a"]) if lit else "#131a42"}" d="M{n(x)} {n(y)}h{n(w)}v{n(h)}h{n(-w)}z"/>'
    return light + f'<path fill="none" stroke="{TRIM}" stroke-width="1.3" d="M{n(x)} {n(y)}h{n(w)}v{n(h)}h{n(-w)}zM{n(x+w/2)} {n(y)}v{n(h)}M{n(x)} {n(y+h*.4)}h{n(w)}"/>'


def street():
    out, x, last, kinds, i = [], -18, None, ["neck", "step", "bell", "flat", "spout", "step", "neck", "bell"], 0
    while x < W:
        w, wall = rnd.uniform(70, 92), rnd.choice([c for c in WALLS if c != last])
        out.append(house(x, w, rnd.uniform(86, 122), kinds[i % 8], wall))
        x, last, i = x + w, wall, i + 1
    return "".join(out)


def tower(x, base, s):
    """The Westerkerk, far away."""
    box = lambda a, b, c: f"M{n(x-a*s)} {n(base-b*s)}h{n(2*a*s)}v{n(-(c-b)*s)}h{n(-2*a*s)}z"
    return (f'<path fill="#2b2c68" d="{box(34, 0, 170)}{box(27, 178, 232)}{box(19, 239, 282)}{box(11, 288, 312)}"/><path fill="#46478f" d="{box(39, 170, 178)}{box(31, 232, 239)}{box(22, 282, 288)}"/>'
            f'<path fill="#3f72c4" d="M{n(x-15*s)} {n(base-312*s)}q{n(-5*s)} {n(-14*s)} {n(4*s)} {n(-20*s)}q{n(11*s)} {n(-12*s)} {n(22*s)} 0q{n(9*s)} {n(6*s)} {n(4*s)} {n(20*s)}z"/><path stroke="#ffd24f" stroke-width="2" d="M{n(x)} {n(base-340*s)}v{n(-24*s)}"/><circle cx="{n(x)}" cy="{n(base-205*s)}" r="{n(14*s)}" fill="#ffe0a0"/>')


def limb(d, width, colour):
    return f'<path fill="none" stroke="{colour}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round" d="{d}"/>'


def leg(which, cloth, shoe):
    return f'<g transform="translate(1 -66)"><g class="leg {which}">{limb("M0 0L10 26 2 54", 17, cloth)}<path fill="{shoe}" d="M-6 50h16l11 8q3 8 -4 8h-23z"/></g></g>'


RASCAL = ('<g class="bob">' + leg("l2", "#1d2350", "#d5d9ea") + limb("M18 -112L-8 -98 -20 -116", 13, "#c93d2b")
          + "".join(f'<g transform="translate({x} {y}) rotate({a})"><path fill="{c}" d="M-7 -34h14v36h-14z"/><path fill="#fff" d="M-7 -22h14v6h-14z"/><path fill="#ffd24f" d="M-9 -33L0 -52 9 -33z"/></g>' for x, y, a, c in ((-20, -114, -22, "#ff4f5e"), (-4, -122, -6, "#4f8fe8")))
          + '<path class="spark" fill="#fff" d="M-44 -170l3 8 8 1 -6 6 2 8 -7 -4 -7 4 2 -8 -6 -6 8 -1z"/>'
          + '<rect x="-34" y="-118" width="32" height="50" rx="10" transform="rotate(14 -18 -92)" fill="#3f4f8f"/>' + limb("M2 -70L17 -108", 37, "#ff6a4d") + leg("l1", "#2a3268", "#fff")
          + '<path fill="#ffc02e" d="M14 -124q-26 4 -46 -8 6 16 -2 26 26 6 50 -6z"/><circle cx="28" cy="-146" r="19" fill="#f8c9a2"/><path fill="#7b3fd0" d="M7 -155q0 -24 21 -24 20 0 20 20z"/><path fill="#a877f0" d="M5 -158l43 -3v8l-42 4z"/><circle cx="23" cy="-183" r="8" fill="#fff"/><circle cx="38" cy="-146" r="2.9" fill="#1d1430"/><path fill="#fff" stroke="#1d1430" stroke-width="1.8" d="M33 -138q6 7 12 -1z"/>'
          + limb("M20 -110L44 -94 64 -112", 14, "#ff7f5f") + '<circle cx="66" cy="-115" r="7.5" fill="#f8c9a2"/></g>')
PATROL = ('<path fill="url(#beam)" d="M66 -112L300 -172V-62z"/><g class="bob">' + leg("l1", "#14204e", "#0b1030") + limb("M18 -112L-10 -100 -24 -84", 14, "#27449c") + limb("M2 -70L17 -108", 38, "#2f55c4")
          + '<path stroke="#e8ee3f" stroke-width="38" d="M3 -73L16 -106"/><path stroke="#fff" stroke-width="6" d="M-14 -84l35 12M-9 -98l37 12"/>' + leg("l2", "#1b2a66", "#0b1030")
          + '<circle cx="28" cy="-145" r="19" fill="#dda27c"/><path fill="#2344a8" d="M8 -148q-2 -22 20 -23 21 0 20 19z"/><path fill="#142a70" d="M7 -150l42 -3q14 2 16 7l-57 4z"/><circle cx="27" cy="-160" r="5" fill="#ffd24f"/><circle cx="38" cy="-141" r="2.8" fill="#1d1430"/><ellipse cx="40" cy="-131" rx="4.5" ry="3.6" fill="#5b2030"/>'
          + limb("M20 -110L42 -98 58 -110", 14, "#3b66dd") + '<path fill="#0b1030" d="M52 -117h24v10h-24z"/><path fill="#ffd24f" d="M76 -120h9v16h-9z"/><circle cx="60" cy="-109" r="7" fill="#dda27c"/></g>')


def bike(x, colour, flip=1, basket=False):
    """A Dutch bike: upright, with a chain case and a carrier."""
    return (f'<g transform="translate({x} {QUAY}) scale({n(.4*flip)} .4)" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="#0a0f2c" stroke-width="5" d="M-57 -24a23 23 0 1 0 46 0a23 23 0 1 0 -46 0M11 -24a23 23 0 1 0 46 0a23 23 0 1 0 -46 0"/>'
            f'<path stroke="{colour}" stroke-width="6" d="M-34 -24L-16 -56Q4 -34 24 -62M-16 -56L0 -24H-34M0 -24L24 -62L34 -24M24 -62l-3 -14h12M-50 -50h28"/><path stroke="#0a0f2c" stroke-width="7" d="M-26 -62h18"/>'
            + ('<path fill="#b98a55" stroke="#7a5633" stroke-width="3" d="M28 -74h28l-4 20h-20z"/>' if basket else "") + "</g>")


CYCLIST = ('<path fill="url(#beam)" opacity=".7" d="M66 -61L300 -104V6z"/>' + '<g fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="#0a0f2c" stroke-width="5" d="M-57 -24a23 23 0 1 0 46 0a23 23 0 1 0 -46 0M11 -24a23 23 0 1 0 46 0a23 23 0 1 0 -46 0"/><path class="wheel" stroke="#5d6796" stroke-width="2" d="M-22 0H22M0 -22V22"/><path stroke="#ff6a5a" stroke-width="6" d="M-34 -24L-16 -56Q4 -34 24 -62M-16 -56L0 -24H-34M0 -24L24 -62L34 -24M24 -62l-3 -14h12"/></g>'
           + '<g transform="translate(-14 -72)"><g class="pedal l2">' + limb("M0 0L26 18 16 46", 14, "#1a2250") + '</g></g>' + limb("M-14 -72L2 -116", 32, "#2a9d8f") + '<g transform="translate(-14 -72)"><g class="pedal">' + limb("M0 0L28 14 18 46", 15, "#2a3268") + '</g></g>'
           + limb("M4 -112L16 -88 30 -78", 11, "#238276") + '<path fill="#e0485a" d="M-6 -126q12 8 26 2l-2 11q-14 5 -26 -1zM-4 -122l-26 8 2 9 26 -8z"/><circle cx="10" cy="-142" r="17" fill="#f2c19a"/><path fill="#7a4a2c" d="M-8 -140q-4 -22 18 -22 18 0 17 14 -12 -4 -20 0 -4 10 -4 20 -10 0 -11 -12z"/><circle cx="19" cy="-141" r="2.500" fill="#1d1430"/><circle cx="52" cy="-60" r="5" fill="#fff6c8"/>')
PARKED = [bike(x, c, f, b) for x, c, f, b in ((66, "#ffd24f", 1, True), (252, "#8fd0ff", -1, False), (300, "#ff6a5a", 1, False), (540, "#7be3a0", 1, True), (742, "#c79bff", -1, False), (790, "#ffb347", 1, True), (1010, "#8fd0ff", 1, False), (1150, "#ff6a5a", -1, False))]


def head(x, y, skin, hair, hat=None):
    """Somebody seen from the water: shoulders, head and hair or a winter hat."""
    top = f'<path fill="{hat}" d="M{n(x-5)} {n(y-1)}q0 -7 5 -7t5 7z"/><circle cx="{x}" cy="{n(y-8.500)}" r="1.800" fill="#fff"/>' if hat else f'<path fill="{hair}" d="M{n(x-5)} {n(y+2)}q-1 -9 5 -9t5 7q-5 -3 -7 -1z"/>'
    return f'<circle cx="{x}" cy="{y}" r="4.600" fill="{skin}"/>{top}'


def boat():
    """The boat with a glass roof that shows visitors round the canals: left is the bow."""
    o = []
    # Light on the water, wake and the wave at the bow.
    o.append('<ellipse cx="0" cy="17" rx="190" ry="11" fill="url(#lamp)"/><path class="r0" fill="none" stroke="#dfe9ff" stroke-width="2.400" stroke-linecap="round" opacity=".75" d="M-176 12q-12 1 -22 6M-170 15q-14 3 -26 9M172 11h34M176 15h52M168 19h30"/>')
    o.append('<path fill="url(#beamb)" d="M-166 -8L-330 -24V16z"/><g class="rock">')
    # Hull with its stripe, rubbing strake, name and buoys.
    o.append('<path fill="#10163f" d="M-178 -12Q-120 -7 0 -7H150q16 0 20 -7l4 2q0 18 -14 27H-140q-26 -4 -38 -27z"/><path fill="#c8323c" d="M-166 4Q-110 7 0 7H171q-4 5 -11 8H-140q-15 -3 -26 -11z"/><path fill="none" stroke="#f0e2cf" stroke-width="2.400" d="M-178 -12Q-120 -7 0 -7H150q16 0 20 -7"/>')
    o.append(f'<path fill="#f0e2cf" d="{write("MOKUM", 11, -118, 4)}"/>')
    for x in (-62, 96):
        o.append(f'<circle cx="{x}" cy="2" r="5" fill="none" stroke="#fff" stroke-width="3.200"/><circle cx="{x}" cy="2" r="5" fill="none" stroke="#ff5a4d" stroke-width="3.200" stroke-dasharray="4 3.850"/>')
    # Warm cabin under a curved glass roof, with everybody inside.
    o.append('<path fill="#ffc96b" d="M-132 -9L-112 -36Q-108 -41 -98 -41H84q8 0 10 6l8 27z"/><path fill="#fff0c2" opacity=".55" d="M-120 -25L-112 -36Q-108 -41 -98 -41H84q8 0 10 6l3 10z"/>')
    people = ((-92, "#f2c19a", "#3b2618", None, "#2f55c4"), (-76, "#8d5a3b", "#1d1210", None, "#c8323c"), (-52, "#f8c9a2", "#d9a441", "#7b3fd0", "#2a9d8f"), (-36, "#f2c19a", "#7a4a2c", None, "#5b3a8a"), (-12, "#d99a73", "#1d1210", "#ff6a5a", "#1f3272"), (6, "#f8c9a2", "#b5532a", None, "#d9843c"), (30, "#f2c19a", "#8a8f9e", None, "#3b6b4a"), (46, "#8d5a3b", "#1d1210", "#4f8fe8", "#a8434f"), (70, "#f8c9a2", "#3b2618", None, "#31457f"))
    for x, skin, hair, hat, coat in people:
        o.append(f'<path fill="{coat}" d="M{x-8} -8q0 -11 8 -11t8 11z"/>' + head(x, -23, skin, hair, hat))
    o.append('<path fill="none" stroke="#10163f" stroke-width="2.600" stroke-linejoin="round" d="M-132 -9L-112 -36Q-108 -41 -98 -41H84q8 0 10 6l8 27M-104 -40V-8M-64 -41V-8M-24 -41V-8M18 -41V-8M58 -41V-8"/><path fill="none" stroke="#fff" stroke-width="2" opacity=".6" stroke-linecap="round" d="M-98 -34l-8 12M-56 -35l-5 9M-16 -35l-5 9M26 -35l-5 9"/><path fill="#f0e2cf" d="M-106 -43H88v3.500H-106z"/>')
    # The captain at the wheel in front, and two people with sparklers behind.
    o.append('<path fill="#1b2a66" d="M-156 -11q0 -17 9 -17t9 17z"/>' + head(-147, -32, "#f2c19a", "#8a8f9e") + '<path fill="#fff" d="M-153 -35q0 -6 6 -6t6 6z"/><path fill="#10163f" d="M-155 -34h13v-2.500h-11z"/><path fill="none" stroke="#1b2a66" stroke-width="4" stroke-linecap="round" d="M-150 -22l-10 4"/><path fill="none" stroke="#b98a55" stroke-width="2" d="M-166 -14l5 -9"/>')
    for x, coat, hat, side in ((118, "#ff6a4d", "#ffd24f", -1), (138, "#2a9d8f", "#a877f0", 1)):
        o.append(f'<path fill="{coat}" d="M{x-8} -9q0 -17 8 -17t8 17z"/>' + head(x, -30, "#f8c9a2", "#3b2618", hat) + f'<path fill="none" stroke="{coat}" stroke-width="4" stroke-linecap="round" d="M{x+4*side} -21l{8*side} -10"/><path stroke="#cfd3e6" stroke-width="1.300" d="M{x+12*side} -31l{3*side} -9"/><g transform="translate({x+15*side} -42)"><path class="spark" fill="none" stroke="#ffe9a8" stroke-width="1.500" stroke-linecap="round" d="M-7 0h14M0 -7v14M-5 -5l10 10M-5 5l10 -10"/><circle r="2.200" fill="#fff"/></g>')
    o.append('<path stroke="#f0e2cf" stroke-width="2" d="M164 -11v-34"/><g class="flag"><path fill="#c8323c" d="M165 -45q8 -3 13 0t13 0v5.500q-8 3 -13 0t-13 0z"/><path fill="#fff" d="M165 -39.500q8 -3 13 0t13 0v5.500q-8 3 -13 0t-13 0z"/><path fill="#2f55c4" d="M165 -34q8 -3 13 0t13 0v5.500q-8 3 -13 0t-13 0z"/></g>')
    # Bulbs along the roof to the flag.
    o.append('<path fill="none" stroke="#10163f" stroke-width="1" d="M-104 -50Q0 -42 90 -50L164 -43"/>')
    for i in range(19):
        x = -104 + 268 * i / 18
        y = -50 + 4.5 * math.sin(math.pi * (x + 104) / 194) if x < 90 else -50 + 7 * (x - 90) / 74
        o.append(f'<circle class="w{i%3}" cx="{n(x)}" cy="{n(y+2)}" r="2.300" fill="{["#ffd24f", "#ff6a5a", "#8fd0ff", "#7be3a0"][i%4]}"/>')
    o.append('<circle cx="-168" cy="-9" r="3" fill="#fff6c8"/></g>')
    return f'<g class="boat"><g transform="scale(1.22)">{"".join(o)}</g></g>'


sky, wet = zip(*(firework(*f) for f in SHOW))
halos = "".join(f'<radialGradient id="h{i}"><stop stop-color="{f[3]}" stop-opacity=".5"/><stop offset="1" stop-color="{f[3]}" stop-opacity="0"/></radialGradient>' for i, f in enumerate(SHOW))
stars = "".join(f'<circle cx="{rnd.randrange(W)}" cy="{rnd.randrange(390)}" r="{n(rnd.uniform(.6, 1.8))}" opacity="{n(rnd.uniform(.3, .9))}"{rnd.choice(["", "", chr(32) + "class=" + chr(34) + "w1" + chr(34)])}/>' for _ in range(90))
ripples = "".join(f'<path class="r{i%3}" stroke="{rnd.choice(["#ffc96b", "#ffc96b", "#ffe0a0", "#8fd0ff", "#ff8a7a"])}" stroke-width="{n(rnd.uniform(1.4, 3))}" opacity="{n(rnd.uniform(.25, .75))}" d="M{rnd.randrange(W)} {n(rnd.uniform(QUAY+24, H-6))}h{n(rnd.uniform(10, 46))}"/>' for i in range(84))
lamps = "".join(f'<g transform="translate({x} {QUAY})"><circle cy="-52" r="30" fill="url(#lamp)"/><path fill="#060a1c" d="M-1.5 0v-44h3v44zM-4 -45l-3 -13h14l-3 13zM-8 -58h16l-5 -5h-6z"/><path fill="#ffe9b0" d="M-3.4 -46l-2 -11h10.800l-2 11z"/></g>' for x in (110, 360, 610, 860, 1110))
first, second, small = write("FIREWORK", 118, 600, 176), write("BUSTERS", 118, 600, 280), write("a chase game in real Dutch streets", 30, 600, 334)
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" role="img" aria-label="Firework Busters: fireworks over a canal in Amsterdam at night, while a patrol officer chases somebody with rockets along the water, past bikes and a tour boat">
<style>
.fw path{{fill:none;stroke-linecap:round}}.up,.open,.tips,.halo,.wet{{animation:{ROUND}s linear infinite both}}
.up{{animation-name:up}}@keyframes up{{0%{{transform:translateY(300px) scaleY(.6);opacity:0}}2%{{opacity:.9}}13%{{transform:none;opacity:.9}}14%,100%{{transform:none;opacity:0}}}}
.open{{animation-name:open;animation-timing-function:cubic-bezier(.1,.7,.3,1)}}@keyframes open{{0%,13%{{transform:scale(.03);opacity:0}}14%{{transform:scale(.1);opacity:1}}26%{{transform:scale(1);opacity:1}}38%{{transform:scale(1.05) translateY(6px);opacity:.75}}52%,100%{{transform:scale(1.07) translateY(20px);opacity:0}}}}
.tips{{animation-name:tips}}@keyframes tips{{0%,22%{{transform:scale(.9);opacity:0}}25%{{transform:none;opacity:1}}28%{{opacity:.2}}31%{{opacity:1}}34%{{opacity:.3}}38%{{opacity:1}}42%{{opacity:.3}}56%,100%{{transform:scale(1.05) translateY(34px);opacity:0}}}}
.halo,.wet{{animation-name:flash}}@keyframes flash{{0%,13%{{opacity:0}}16%{{opacity:1}}30%{{opacity:.7}}50%,100%{{opacity:0}}}}
.w0{{animation:glow 3.1s infinite}}.w1{{animation:glow 4.3s -1s infinite}}.w2{{animation:glow 5.2s -2.4s infinite}}@keyframes glow{{50%{{opacity:.4}}}}
.r0{{animation:wave 3.4s ease-in-out infinite alternate}}.r1{{animation:wave 4.6s -2s ease-in-out infinite alternate-reverse}}.r2{{animation:wave 5.4s -1s ease-in-out infinite alternate}}@keyframes wave{{from{{transform:translateX(-9px)}}to{{transform:translateX(9px)}}}}
.runner{{animation:run 9s linear infinite}}.lead{{animation-delay:-.78s}}@keyframes run{{from{{transform:translate(-230px,{QUAY}px)}}to{{transform:translate(1310px,{QUAY}px)}}}}.cyclist{{animation:ride 15s -4s linear infinite}}@keyframes ride{{from{{transform:translate(1340px,{QUAY}px)}}to{{transform:translate(-140px,{QUAY}px)}}}}.wheel{{transform:translate(34px,-24px)}}.boat{{animation:sail 52s -21s linear infinite}}@keyframes sail{{from{{transform:translate(1460px,{H-31}px)}}to{{transform:translate(-300px,{H-31}px)}}}}.rock{{animation:rock 2.8s ease-in-out infinite alternate}}@keyframes rock{{from{{transform:rotate(-.5deg)}}to{{transform:translateY(1.5px) rotate(.5deg)}}}}.flag{{transform-box:fill-box;transform-origin:0 50%;animation:flag 1.1s ease-in-out infinite alternate}}@keyframes flag{{from{{transform:skewY(-5deg)}}to{{transform:skewY(6deg) scaleX(.94)}}}}
.pedal{{animation:pedal .5s ease-in-out infinite alternate}}@keyframes pedal{{from{{transform:rotate(-14deg)}}to{{transform:rotate(16deg)}}}}
.leg{{animation:stride .36s ease-in-out infinite alternate}}.l2{{animation-delay:-.36s}}@keyframes stride{{from{{transform:rotate(44deg)}}to{{transform:rotate(-40deg)}}}}
.bob{{animation:bob .18s ease-in-out infinite alternate}}@keyframes bob{{to{{transform:translateY(-5px)}}}}
.spark{{transform-box:fill-box;transform-origin:center;animation:spark .3s steps(2) infinite}}@keyframes spark{{50%{{transform:scale(1.6) rotate(40deg)}}}}
@media (prefers-reduced-motion:reduce){{*{{animation:none!important}}.up{{opacity:0}}.runner{{transform:translate(520px,{QUAY}px)}}.lead{{transform:translate(654px,{QUAY}px)}}.cyclist{{transform:translate(1060px,{QUAY}px)}}.boat{{transform:translate(800px,{H-31}px)}}}}
</style>
<defs><linearGradient id="n" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#04071a"/><stop offset=".55" stop-color="#0c1338"/><stop offset=".86" stop-color="#2b2259"/></linearGradient><linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#1a1a4c"/><stop offset="1" stop-color="#060a22"/></linearGradient><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#060a22" stop-opacity=".15"/><stop offset="1" stop-color="#060a22" stop-opacity=".8"/></linearGradient>
<radialGradient id="lamp"><stop stop-color="#ffd98a" stop-opacity=".55"/><stop offset="1" stop-color="#ffd98a" stop-opacity="0"/></radialGradient><linearGradient id="beam" gradientUnits="userSpaceOnUse" x1="66" x2="300" y1="0" y2="0"><stop stop-color="#fff6c8" stop-opacity=".8"/><stop offset="1" stop-color="#fff6c8" stop-opacity="0"/></linearGradient>{halos}<linearGradient id="beamb" gradientUnits="userSpaceOnUse" x1="-166" x2="-330" y1="0" y2="0"><stop stop-color="#fff6c8" stop-opacity=".6"/><stop offset="1" stop-color="#fff6c8" stop-opacity="0"/></linearGradient>
<filter id="soft"><feGaussianBlur stdDeviation="1.4 3"/></filter><clipPath id="c"><rect width="{W}" height="{H}" rx="28"/></clipPath></defs>
<g clip-path="url(#c)"><path fill="url(#n)" d="M0 0h{W}v{H}H0z"/><g fill="#fff">{stars}</g>{tower(900, QUAY-52, .44)}
{"".join(sky)}
<g id="row">{street()}</g>
<path fill="url(#sea)" d="M0 {QUAY}h{W}v{H-QUAY}H0z"/><use href="#row" transform="matrix(1 0 0 -1 0 {2*QUAY+16})" opacity=".4" filter="url(#soft)"/><path fill="url(#shade)" d="M0 {QUAY}h{W}v{H-QUAY}H0z"/>
{"".join(wet)}<g fill="none" stroke-linecap="round">{ripples}</g>{boat()}
<path fill="#2a1a3c" d="M0 {QUAY}h{W}v17H0z"/><path fill="#8d7f8a" d="M0 {QUAY-2}h{W}v5H0z"/>{lamps}{"".join(PARKED)}
<g class="cyclist"><g transform="scale(-.46 .46)">{CYCLIST}</g></g><g class="runner"><g transform="scale(.46)">{PATROL}</g></g><g class="runner lead"><g transform="scale(.46)">{RASCAL}</g></g>
<g transform="rotate(-3 600 200)" stroke-linejoin="round"><path d="{first}{second}" fill="#101a3e" stroke="#101a3e" stroke-width="22"/><path d="{first}" fill="#a34a08" transform="translate(0 7)"/><path d="{second}" fill="#2448a8" transform="translate(0 7)"/><path d="{first}" fill="#ffd24f"/><path d="{second}" fill="#fff"/></g>
<path d="{small}" fill="#dfe6ff" stroke="#0c1338" stroke-width="7" paint-order="stroke" stroke-linejoin="round"/>
</g></svg>
'''
out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "docs/banner.svg"
out.write_text(svg)
print(f"{out.name}: {len(svg) / 1000:.0f} kB")
