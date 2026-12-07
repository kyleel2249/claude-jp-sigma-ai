#!/usr/bin/env python3
"""
Generates every Sigma AI brand raster from one design (a rounded Sigma with two "agent node" dots on navy).

Outputs (run from the repo root:  python3 scripts/generate-brand-assets.py):
  public/                      favicon.ico, favicon-32.png, apple-touch-icon.png, icon-192.png, icon-512.png, icon-maskable-512.png
  android/app/src/main/res/    mipmap-*/ic_launcher.png, ic_launcher_round.png, ic_launcher_foreground.png,
                               drawable*/splash.png (portrait, landscape and default)

public/favicon.svg and the vector drawables are hand-written to match this design and are not touched here.
Needs Pillow only (pip install pillow).
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
RES = ROOT / "android/app/src/main/res"

NAVY = (7, 26, 51)          # #071A33  (also android ic_launcher_background)
GLOW = (103, 197, 255)      # #67C5FF  accent light from the app palette
TOP = (232, 246, 255)       # sigma gradient top
BOT = (103, 197, 255)       # sigma gradient bottom
NODE = (73, 217, 165)       # #49D9A5  "ok" green from the app palette
SS = 4                      # supersampling factor

# Sigma polyline in normalised 0..1 coordinates, sized to sit inside the 66/108 adaptive-icon safe zone.
SIGMA = [(0.68, 0.32), (0.34, 0.32), (0.54, 0.50), (0.34, 0.68), (0.68, 0.68)]
NODES = [(0.745, 0.32), (0.745, 0.68)]
STROKE = 0.072
NODE_R = 0.030


def _xf(p, zoom):
    return (0.5 + (p[0] - 0.5) * zoom, 0.5 + (p[1] - 0.5) * zoom)


def foreground(size, zoom=1.0, glow=True):
    """Transparent-background Sigma mark, size x size."""
    s = size * SS
    layer = Image.new("RGBA", (s, s), (0, 0, 0, 0))

    if glow:  # soft radial halo behind the mark
        halo = Image.new("L", (s, s), 0)
        hd = ImageDraw.Draw(halo)
        cx = cy = s / 2
        for i in range(40, 0, -1):
            r = s * 0.36 * zoom * i / 40
            hd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=int(46 * (1 - i / 40) ** 1.6 + 2))
        color = Image.new("RGBA", (s, s), GLOW + (255,))
        layer.paste(color, (0, 0), halo)

    # stroke mask
    mask = Image.new("L", (s, s), 0)
    md = ImageDraw.Draw(mask)
    pts = [(x * s, y * s) for x, y in (_xf(p, zoom) for p in SIGMA)]
    w = max(1, int(STROKE * s * zoom))
    md.line(pts, fill=255, width=w, joint="curve")
    for x, y in (pts[0], pts[-1]):  # round caps
        md.ellipse([x - w / 2, y - w / 2, x + w / 2, y + w / 2], fill=255)

    # vertical gradient fill
    grad = Image.new("RGBA", (s, s))
    gp = grad.load()
    y0, y1 = 0.30 * s, 0.70 * s
    for y in range(s):
        t = min(1.0, max(0.0, (y - y0) / (y1 - y0)))
        c = tuple(int(TOP[i] + (BOT[i] - TOP[i]) * t) for i in range(3)) + (255,)
        for x in range(s):
            gp[x, y] = c
    layer.paste(grad, (0, 0), mask)

    # agent nodes
    d = ImageDraw.Draw(layer)
    for p in NODES:
        x, y = (v * s for v in _xf(p, zoom))
        r = NODE_R * s * zoom
        d.ellipse([x - r, y - r, x + r, y + r], fill=NODE + (255,))

    return layer.resize((size, size), Image.LANCZOS)


def icon(size, shape, zoom):
    """Full launcher icon: navy plate + mark. shape: 'square' (flat), 'rounded', or 'circle'."""
    s = size * SS
    plate = Image.new("RGBA", (s, s), NAVY + (255,))
    if shape != "square":
        m = Image.new("L", (s, s), 0)
        md = ImageDraw.Draw(m)
        if shape == "circle":
            md.ellipse([0, 0, s - 1, s - 1], fill=255)
        else:
            md.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.22), fill=255)
        plate.putalpha(m)
    out = plate.resize((size, size), Image.LANCZOS)
    out.alpha_composite(foreground(size, zoom))
    return out


def save(img, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True)


def web():
    save(icon(32, "rounded", 1.35), PUBLIC / "favicon-32.png")
    save(icon(180, "square", 1.45), PUBLIC / "apple-touch-icon.png")  # iOS applies its own mask
    save(icon(192, "rounded", 1.35), PUBLIC / "icon-192.png")
    save(icon(512, "rounded", 1.35), PUBLIC / "icon-512.png")
    save(icon(512, "square", 1.25), PUBLIC / "icon-maskable-512.png")  # content stays inside the 80% safe zone
    ico = [icon(n, "rounded", 1.35) for n in (16, 32, 48)]
    ico[2].save(PUBLIC / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=ico[:2])


def android_icons():
    legacy = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    for dens, px in legacy.items():
        d = RES / f"mipmap-{dens}"
        save(icon(px, "rounded", 1.35), d / "ic_launcher.png")
        save(icon(px, "circle", 1.35), d / "ic_launcher_round.png")
        fg = int(px * 108 / 48)  # adaptive layers are 108dp
        save(foreground(fg, 1.0), d / "ic_launcher_foreground.png")


def splash():
    def one(w, h, path):
        img = Image.new("RGBA", (w, h), NAVY + (255,))
        side = int(min(w, h) * 0.58)
        mark = foreground(side, 1.0)
        img.alpha_composite(mark, ((w - side) // 2, (h - side) // 2))
        save(img.convert("RGB"), path)

    sizes = {"mdpi": (320, 480), "hdpi": (480, 800), "xhdpi": (720, 1280), "xxhdpi": (960, 1600), "xxxhdpi": (1280, 1920)}
    for dens, (w, h) in sizes.items():
        one(w, h, RES / f"drawable-port-{dens}/splash.png")
        one(h, w, RES / f"drawable-land-{dens}/splash.png")
    one(480, 320, RES / "drawable/splash.png")


if __name__ == "__main__":
    web()
    android_icons()
    splash()
    print("brand assets written")
