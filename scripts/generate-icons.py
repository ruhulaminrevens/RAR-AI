#!/usr/bin/env python3
"""Generates the PWA icons in web/public/icons from design tokens (docs/03_UI_Spec.md).

color.primary #1D4ED8 background, color.onPrimary #FFFFFF chat bubble. Maskable
icons keep the bubble inside the central 80% safe zone. Run: python3 scripts/generate-icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

PRIMARY = (0x1D, 0x4E, 0xD8, 255)
ON_PRIMARY = (0xFF, 0xFF, 0xFF, 255)
OUT = Path(__file__).resolve().parent.parent / "web" / "public" / "icons"


def draw(size: int, maskable: bool) -> Image.Image:
    scale = 4  # supersample for smooth edges
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable:
        d.rectangle([0, 0, s, s], fill=PRIMARY)
        inset = s * 0.24
    else:
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=s * 0.22, fill=PRIMARY)
        inset = s * 0.2
    left, top, right, bottom = inset, inset * 1.05, s - inset, s - inset * 1.25
    d.rounded_rectangle([left, top, right, bottom], radius=(right - left) * 0.22, fill=ON_PRIMARY)
    tail_x = left + (right - left) * 0.28
    d.polygon([(tail_x, bottom - 2), (tail_x + (right - left) * 0.2, bottom - 2), (tail_x - (right - left) * 0.04, bottom + (s - inset - bottom) * 0.9)], fill=ON_PRIMARY)
    cy = (top + bottom) / 2
    r = (right - left) * 0.065
    for i in (-1, 0, 1):
        cx = (left + right) / 2 + i * r * 3.2
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=PRIMARY)
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, size, maskable in [
        ("icon-192.png", 192, False),
        ("icon-512.png", 512, False),
        ("icon-maskable-512.png", 512, True),
        ("apple-touch-icon.png", 180, True),
    ]:
        draw(size, maskable).save(OUT / name, optimize=True)
        print(f"wrote {name}")


if __name__ == "__main__":
    main()
