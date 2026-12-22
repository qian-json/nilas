#!/usr/bin/env python3
"""Draws the link-preview image and the icons into scripts/deploy/site/.

Output:
  social.svg            1200 x 630 source of the link-preview image, text as outlines
  social.png            1200 x 630 link-preview image (og:image, twitter:image)
  favicon.svg           browser tab icon
  favicon.ico           16, 32 and 48 px icons for browsers that skip the SVG
  apple-touch-icon.png  180 x 180 home screen icon, square, no transparency
  tags.html             the <head> lines that name these files

The words come from words.json. The colours are the six in src/app/style/tokens.css.
The text is drawn with Schibsted Grotesk from node_modules, turned into outlines,
so the SVG looks the same with no font installed.

Needs: python3 with fontTools and Pillow, rsvg-convert (librsvg), and node (used to
unpack the WOFF2 font when the Python brotli module is missing).

Run from the repo root:  python3 scripts/deploy/art/draw.py
tests/deploy/art.test.ts checks the output.
"""

import io
import json
import random
import subprocess
import sys
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
SITE = ROOT / "scripts/deploy/site"
FONT = ROOT / "node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2"

# tokens.css
DEEP = "#0a1721"
BLACK_ICE = "#2f5a6a"
WHITE_ICE = "#c7d5dc"
SNOW = "#f2f6f8"
RIME = "#93a9b5"
FLARE = "#ff7a33"


def _node_brotli(data: bytes) -> bytes:
    code = 'process.stdout.write(require("zlib").brotliDecompressSync(require("fs").readFileSync(0)))'
    return subprocess.run(["node", "-e", code], input=data, capture_output=True, check=True).stdout


try:
    import brotli  # noqa: F401
except ImportError:
    sys.modules["brotli"] = types.SimpleNamespace(decompress=_node_brotli)

from fontTools.pens.svgPathPen import SVGPathPen  # noqa: E402
from fontTools.pens.transformPen import TransformPen  # noqa: E402
from fontTools.ttLib import TTFont  # noqa: E402
from fontTools.varLib.instancer import instantiateVariableFont  # noqa: E402
from PIL import Image  # noqa: E402


class Face:
    """One weight of the variable font, set as outlines."""

    def __init__(self, weight: int):
        font = TTFont(str(FONT))
        self.font = instantiateVariableFont(font, {"wght": weight})
        self.cmap = self.font.getBestCmap()
        self.glyphs = self.font.getGlyphSet()
        self.upm = self.font["head"].unitsPerEm
        self.hmtx = self.font["hmtx"]

    def width(self, text: str, size: float) -> float:
        return sum(self.hmtx[self.cmap[ord(c)]][0] for c in text) * size / self.upm

    def path(self, text: str, size: float, x: float, y: float) -> str:
        """SVG path data for text with its baseline at y."""
        s = size / self.upm
        out = []
        for c in text:
            name = self.cmap[ord(c)]
            pen = SVGPathPen(self.glyphs)
            self.glyphs[name].draw(TransformPen(pen, (s, 0, 0, -s, x, y)))
            out.append(pen.getCommands())
            x += self.hmtx[name][0] * s
        return " ".join(p for p in out if p)


def wrap(face: Face, text: str, size: float, width: float) -> list:
    lines, line = [], ""
    for word in text.split():
        trial = f"{line} {word}".strip()
        if line and face.width(trial, size) > width:
            lines.append(line)
            line = word
        else:
            line = trial
    lines.append(line)
    return lines


def poly(points, fill, extra=""):
    pts = " ".join(f"{x:.1f},{y:.1f}" for x, y in points)
    return f'<polygon points="{pts}" fill="{fill}"{extra}/>'


def block(x0, y0, w, h, dx, dy, layers, flare_at=None, columns=True, seed=7, stroke=1.5, water=True):
    """
    An ice block seen from the front right, cut open on the front and right faces.
    (x0, y0) is the front top left corner, w and h the front face, (dx, dy) the depth offset.
    layers: (thickness, colour) from the top down; the last layer fills to the bottom.
    """
    rnd = random.Random(seed)
    parts = []
    # Top face: snow.
    parts.append(poly([(x0, y0), (x0 + w, y0), (x0 + w + dx, y0 + dy), (x0 + dx, y0 + dy)], "url(#snowTop)"))
    y = y0
    bands = []
    for i, (t, colour) in enumerate(layers):
        y1 = y0 + h if i == len(layers) - 1 else y + t
        bands.append((y, y1, colour))
        y = y1
    for ya, yb, colour in bands:
        parts.append(poly([(x0, ya), (x0 + w, ya), (x0 + w, yb), (x0, yb)], colour))
        parts.append(poly([(x0 + w, ya), (x0 + w + dx, ya + dy), (x0 + w + dx, yb + dy), (x0 + w, yb)], colour))
    if columns:
        # Clear ice grows down in long vertical crystals; white ice holds small bubbles.
        clear = next(b for b in bands if b[2] == "url(#clear)")
        cols = []
        x = x0 + 6
        while x < x0 + w - 3:
            o = 0.05 + rnd.random() * 0.12
            cols.append(f'<line x1="{x:.1f}" y1="{clear[0]:.1f}" x2="{x:.1f}" y2="{clear[1]:.1f}" stroke="{WHITE_ICE}" stroke-opacity="{o:.2f}" stroke-width="{1 + rnd.random() * 1.5:.1f}"/>')
            x += 5 + rnd.random() * 9
        parts.extend(cols)
        # Faint lines where each night's growth ends.
        yy = clear[0] + 12
        while yy < clear[1] - 6:
            parts.append(f'<line x1="{x0:.1f}" y1="{yy:.1f}" x2="{x0 + w:.1f}" y2="{yy:.1f}" stroke="{SNOW}" stroke-opacity="0.07" stroke-width="1"/>')
            yy += 9 + rnd.random() * 14
        white = next((b for b in bands if b[2] == WHITE_ICE), None)
        if white:
            for _ in range(70):
                bx = x0 + 4 + rnd.random() * (w - 8)
                by = white[0] + 4 + rnd.random() * (white[1] - white[0] - 8)
                parts.append(f'<circle cx="{bx:.1f}" cy="{by:.1f}" r="{0.8 + rnd.random() * 1.6:.1f}" fill="{SNOW}" fill-opacity="{0.35 + rnd.random() * 0.4:.2f}"/>')
    yb = y0 + h
    water_top = bands[-1][0] if water else yb
    # Shade the right face of the ice.
    parts.append(poly([(x0 + w, y0), (x0 + w + dx, y0 + dy), (x0 + w + dx, water_top + dy), (x0 + w, water_top)], "#000", ' fill-opacity="0.3"'))
    if water:
        # Water under the ice: fades into the page.
        parts.append(poly([(x0, water_top), (x0 + w, water_top), (x0 + w, yb), (x0, yb)], "url(#fade)"))
        parts.append(poly([(x0 + w, water_top), (x0 + w + dx, water_top + dy), (x0 + w + dx, yb + dy), (x0 + w, yb)], "url(#fadeSide)"))
    if flare_at is not None:
        fy = y0 + flare_at
        parts.append(f'<polyline points="{x0:.1f},{fy:.1f} {x0 + w:.1f},{fy:.1f} {x0 + w + dx:.1f},{fy + dy:.1f}" fill="none" stroke="{FLARE}" stroke-width="{stroke * 2:.1f}"/>')
    # Edges.
    parts.append(f'<polyline points="{x0:.1f},{y0:.1f} {x0 + w:.1f},{y0:.1f} {x0 + w + dx:.1f},{y0 + dy:.1f}" fill="none" stroke="#fff" stroke-opacity="0.9" stroke-width="{stroke:.1f}"/>')
    parts.append(f'<line x1="{x0 + w:.1f}" y1="{y0:.1f}" x2="{x0 + w:.1f}" y2="{water_top:.1f}" stroke="{SNOW}" stroke-opacity="0.35" stroke-width="{stroke:.1f}"/>')
    if water:
        # The underside of the ice.
        parts.append(f'<polyline points="{x0:.1f},{water_top:.1f} {x0 + w:.1f},{water_top:.1f} {x0 + w + dx:.1f},{water_top + dy:.1f}" fill="none" stroke="{RIME}" stroke-opacity="0.7" stroke-width="{stroke:.1f}" stroke-dasharray="{stroke * 4:.0f} {stroke * 3:.0f}"/>')
    return "\n  ".join(parts)


def defs(water_top, water_bottom, side_dy=0):
    return f"""<defs>
  <radialGradient id="glow" cx="930" cy="330" r="460" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#15303f"/>
    <stop offset="1" stop-color="{DEEP}"/>
  </radialGradient>
  <linearGradient id="snowTop" x1="0" y1="1" x2="0" y2="0">
    <stop offset="0" stop-color="{SNOW}"/>
    <stop offset="1" stop-color="#dbe5ea"/>
  </linearGradient>
  <linearGradient id="clear" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#3d6f80"/>
    <stop offset="1" stop-color="{BLACK_ICE}"/>
  </linearGradient>
  <linearGradient id="fade" x1="0" y1="{water_top}" x2="0" y2="{water_bottom}" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#21495b"/>
    <stop offset="1" stop-color="{DEEP}" stop-opacity="0"/>
  </linearGradient>
  <linearGradient id="fadeSide" x1="0" y1="{water_top + side_dy}" x2="0" y2="{water_bottom + side_dy}" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#173442"/>
    <stop offset="1" stop-color="{DEEP}" stop-opacity="0"/>
  </linearGradient>
</defs>"""


def social(words) -> str:
    bold, plain = Face(850), Face(450)
    name_size, line_size, line_gap = 172, 36, 48
    x = 80
    lines = wrap(plain, words["sentence"], line_size, 520)
    name_base = 268
    text = [f'<path d="{bold.path(words["title"], name_size, x - 6, name_base)}" fill="{SNOW}"/>']
    for i, line in enumerate(lines):
        text.append(f'<path d="{plain.path(line, line_size, x, name_base + 86 + i * line_gap)}" fill="{WHITE_ICE}"/>')
    x0, y0, w, h, dx, dy = 690, 214, 300, 316, 130, -88
    layers = [(30, "#eef3f6"), (44, WHITE_ICE), (150, "url(#clear)"), (0, "none")]
    water_top = y0 + 30 + 44 + 150
    art = block(x0, y0, w, h, dx, dy, layers, flare_at=30 + 44 + 62)
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<title>{words["title"]}</title>
<desc>{words["alt"]}</desc>
{defs(water_top, y0 + h, dy)}
<rect width="1200" height="630" fill="{DEEP}"/>
<rect width="1200" height="630" fill="url(#glow)"/>
<g>
  {art}
</g>
<g>
  {chr(10).join("  " + t for t in text)}
</g>
</svg>
"""


def icon(rounded: bool) -> str:
    """The block alone on the page colour, in a 64 unit square."""
    r = 12 if rounded else 0
    x0, y0, w, h, dx, dy = 11, 24, 28, 30, 14, -11
    layers = [(4, "#eef3f6"), (5, WHITE_ICE), (21, "url(#clear)")]
    art = block(x0, y0, w, h, dx, dy, layers, flare_at=4 + 5 + 9, columns=False, stroke=1.4, water=False)
    # The home screen icon has no corner of its own (the phone rounds it), so the block fills more of it.
    view = "0 0 64 64" if rounded else "5 6 54 54"
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="{view}">
<title>Nilas</title>
{defs(0, 1)}
<rect width="64" height="64" rx="{r}" fill="{DEEP}"/>
{art}
</svg>
"""


def png(svg: str, size_w: int, size_h: int) -> bytes:
    out = subprocess.run(
        ["rsvg-convert", "--format", "png", "--width", str(size_w), "--height", str(size_h)],
        input=svg.encode(), capture_output=True, check=True,
    ).stdout
    return out


def flatten(data: bytes) -> bytes:
    """PNG without an alpha channel, smallest encoding."""
    im = Image.open(io.BytesIO(data))
    bg = Image.new("RGB", im.size, DEEP)
    bg.paste(im, mask=im.getchannel("A") if im.mode == "RGBA" else None)
    buf = io.BytesIO()
    bg.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def tags(words) -> str:
    d = words["description"]
    a = words["alt"]
    t = words["title"]
    return f"""<title>{t}</title>
<meta name="description" content="{d}" />
<link rel="icon" href="./favicon.ico" sizes="48x48" />
<link rel="icon" type="image/svg+xml" href="./favicon.svg" />
<link rel="apple-touch-icon" href="./apple-touch-icon.png" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="{t}" />
<meta property="og:title" content="{t}" />
<meta property="og:description" content="{d}" />
<meta property="og:image" content="./social.png" />
<meta property="og:image:type" content="image/png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="{a}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="{t}" />
<meta name="twitter:description" content="{d}" />
<meta name="twitter:image" content="./social.png" />
<meta name="twitter:image:alt" content="{a}" />
"""


def main():
    words = json.loads((HERE / "words.json").read_text())
    SITE.mkdir(parents=True, exist_ok=True)
    s = social(words)
    (SITE / "social.svg").write_text(s)
    (SITE / "social.png").write_bytes(flatten(png(s, 1200, 630)))
    fav = icon(rounded=True)
    (SITE / "favicon.svg").write_text(fav)
    (SITE / "apple-touch-icon.png").write_bytes(flatten(png(icon(rounded=False), 180, 180)))
    ico = Image.open(io.BytesIO(png(fav, 48, 48)))
    sizes = [(16, 16), (32, 32), (48, 48)]
    frames = [Image.open(io.BytesIO(png(fav, n, n))).convert("RGBA") for n, _ in sizes]
    ico.save(SITE / "favicon.ico", format="ICO", sizes=sizes, append_images=frames)
    (SITE / "tags.html").write_text(tags(words))
    for f in ["social.svg", "social.png", "favicon.svg", "favicon.ico", "apple-touch-icon.png", "tags.html"]:
        print(f"{(SITE / f).relative_to(ROOT)}  {(SITE / f).stat().st_size} bytes")


if __name__ == "__main__":
    main()
