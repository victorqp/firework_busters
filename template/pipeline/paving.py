"""What the ground is made of. The national map tells what a surface is for and, apart from that, what it is laid with.

A kind of ground is written as "role" or "role.material": "footway" has slabs, "footway.brick" clay bricks.
"""
MATERIAL = {
    "gebakken klinkers": "brick", "betonstraatstenen": "stone", "tegels": "slab", "beton element": "slab", "sierbestrating": "sett", "grasklinkers": "grass",
    "asfalt": "tar", "cementbeton": "tar", "gesloten verharding": "tar",
    "half verhard": "gravel", "grind": "gravel", "gravel": "gravel", "schelpen": "gravel", "puin": "gravel", "onverhard": "gravel", "zand": "gravel", "boomschors": "gravel",
}
# What a role has when nothing is written after it, and what else it can have.
PLAIN = {"footway": "slab", "paving": "slab", "asphalt": "tar", "brickroad": "brick", "parking": "stone", "cycleway": "red", "busway": "tar"}
OTHERS = {
    "footway": ["gravel", "tar", "brick", "stone", "sett"], "paving": ["gravel", "tar", "brick", "stone", "sett"],
    "asphalt": ["gravel"], "brickroad": ["stone", "sett", "slab"], "parking": ["gravel", "tar", "brick", "grass", "sett"],
    "cycleway": ["tar", "slab", "brick", "gravel"], "busway": ["brick"],
    "grass": ["rough"],  # mown once or twice a year: knee high and the colour of straw
}


def role(kind):
    return kind.split(".")[0]


def kinds(order):
    """Every kind of ground, painted from bottom to top."""
    return [k for r in order for k in (r, *(f"{r}.{m}" for m in OTHERS.get(r, [])))]


def redness(seen, grey=.06):
    """How much redder than asphalt a surface looks from the air, or None when it lies in the shade, where everything is blue.
    `grey` is how red the asphalt of this place looks, because every flight has its own light."""
    if not seen or seen[3] < 60:
        return None
    light = sum(seen[:3]) / 3
    red = (seen[0] - seen[2]) / light
    return red - grey if light > 100 and red > -.04 else None


def laid(kind, props, seen=None, narrow=False, usual="stone", grey=.06):
    """The role with its material. `seen` is the colour in the aerial photo. It tells a red cycle path from a black one, and
    where the map only says "open paving" whether that is red clay or grey brown concrete; `usual` is what to take without a photo.
    A strip of half a metre is a gutter, of the same stones as what lies next to it."""
    if kind not in PLAIN:
        return kind
    m = MATERIAL.get(props.get("plus_fysiek_voorkomen")) or MATERIAL.get(props.get("fysiek_voorkomen"))
    if kind == "cycleway" and m == "tar":
        red = redness(seen, grey)
        return "cycleway.tar" if red is not None and red < .03 else "cycleway"
    if m is None and kind in ("brickroad", "parking", "footway") and props.get("fysiek_voorkomen") == "open verharding":
        red = redness(seen, grey)
        if kind == "footway":
            m = "brick" if red is not None and red > .1 else None
        else:
            # Where nearly every road that was noted is of clay, the others are as well, whatever the light did to the photo.
            m = "brick" if usual == "clay" and kind == "brickroad" else "stone" if narrow else "brick" if (red > .08 if red is not None else usual == "brick" and kind == "brickroad") else "stone"
    if kind == "cycleway" and m in ("stone", "sett"):
        m = "brick"
    if m is None or m == PLAIN[kind] or m not in OTHERS[kind]:
        return kind
    return f"{kind}.{m}"
